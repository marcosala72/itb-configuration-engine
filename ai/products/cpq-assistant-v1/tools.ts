import { normalize, resolveReference } from './catalog-context.ts';
import type { Reference } from './catalog-context.ts';
import { AssistantError } from './cpq.ts';
import type { CpqClient } from './cpq.ts';
import type { bindContext } from './context.ts';
import { proposalInput, proposeConfiguration } from './proposal.ts';
import { z } from './sdk.ts';

const reference = z.string().trim().min(1).max(120);
export const toolDefinitions = {
  search_catalog: {
    description: 'Find catalog products. For a specific product category or feature, use productCodes containing only the relevant exact codes from the catalog index. Do not include related accessories unless requested. Use query for general text search or a whole group; omit both to browse.',
    inputSchema: z.strictObject({ query: reference.optional(), productCodes: z.array(reference).min(1).max(100).optional() }),
  },
  get_available_options: {
    description: 'Read option compatibility in the current configuration. May filter by group code or group name from the catalog index. This is not stock.',
    inputSchema: z.strictObject({ groupCode: reference.optional() }),
  },
  get_product_details: {
    description: 'Read catalog price and details for a product code or commercial name. Use the catalog index for the product reference.',
    inputSchema: z.strictObject({ product: reference }),
  },
  get_standard_equipment: {
    description: 'Read what the catalog explicitly documents as included standard equipment or as included in the base price.',
    inputSchema: z.strictObject({}),
  },
  get_current_configuration: {
    description: 'Read the current configuration, its selected options and validation issues.',
    inputSchema: z.strictObject({}),
  },
  propose_configuration: {
    description: 'Evaluate the complete proposed selection without applying it. Send only selectedOptions with exact catalog codes, including all unchanged selections.',
    inputSchema: proposalInput,
  },
  get_configuration_price: {
    description: 'Read the CPQ totals for the current configuration and current discounts. Cannot simulate or modify discounts.',
    inputSchema: z.strictObject({}),
  },
};

export type ToolName = keyof typeof toolDefinitions;
export type ToolCall = { name: string; args: unknown };
type BoundContext = ReturnType<typeof bindContext>;
type CatalogGroup = Awaited<ReturnType<CpqClient['catalog']>>['groups'][number];
type PriceContext = Awaited<ReturnType<BoundContext['evaluate']>>;

export class AmbiguousReferenceError extends AssistantError {
  candidates: Reference[];

  constructor(code: 'PRODUCT_AMBIGUOUS' | 'GROUP_AMBIGUOUS', candidates: Reference[]) {
    super(code);
    this.candidates = candidates;
  }
}

function configurationData({ revision, requestId, request, evaluation }: PriceContext) {
  return {
    revision, requestId, request, catalogVersion: evaluation.catalogVersion,
    valid: evaluation.valid, selectedOptions: evaluation.selectedOptions,
    violations: evaluation.violations, appliedRules: evaluation.appliedRules,
  };
}

export async function executeTool(cpq: CpqClient, context: BoundContext, { name, args }: ToolCall, publicQuestion?: string) {
  switch (name) {
    case 'search_catalog': {
      const input = toolDefinitions.search_catalog.inputSchema.safeParse(args);
      if (!input.success) throw new AssistantError('INVALID_TOOL_INPUT');
      const catalog = await cpq.catalog();
      const query = normalize(input.data.query ?? '');
      const matches = (value: string) => query.split(' ').every(term => normalize(value).includes(term));
      const groups = catalog.groups.filter(group => matches(group.code + ' ' + group.label));
      const matchedGroups = new Set(groups.map(group => group.code));
      const codes = input.data.productCodes;
      if (codes && (input.data.query !== undefined || new Set(codes).size !== codes.length ||
        codes.some(code => !catalog.options.some(option => option.code === code)))) {
        throw new AssistantError('INVALID_TOOL_INPUT');
      }
      const options = codes
        ? catalog.options.filter(option => codes.includes(option.code))
        : catalog.options.filter(option => matchedGroups.has(option.group) ||
          matches(option.code + ' ' + option.name));
      const modelMatches = matches(catalog.model.code + ' ' + catalog.model.name);
      return {
        kind: name, model: catalog.model, modelMatches: codes ? false : modelMatches, groups: codes ? [] : groups, options,
        standardEquipment: 'not_available' as const,
      } as const;
    }
    case 'get_product_details': {
      const input = toolDefinitions.get_product_details.inputSchema.safeParse(args);
      if (!input.success) throw new AssistantError('INVALID_TOOL_INPUT');
      const catalog = await cpq.catalog();
      const fields = ({ code, name }: Reference) => ({ code, name });
      const matches = resolveReference(input.data.product, catalog.options, fields);
      if (matches.length === 0) throw new AssistantError('PRODUCT_NOT_FOUND');
      if (matches.length > 1) throw new AmbiguousReferenceError('PRODUCT_AMBIGUOUS', matches.map(fields));
      const option = matches[0];
      return {
        kind: name, modelCode: catalog.model.code, catalogVersion: catalog.model.catalogVersion,
        currency: catalog.model.currency, option, group: catalog.groups.find(group => group.code === option.group),
        technicalLabel: option.name, technicalSpecifications: null, description: null, standardEquipment: 'not_available',
      } as const;
    }
    case 'get_standard_equipment': {
      if (!toolDefinitions.get_standard_equipment.inputSchema.safeParse(args).success) {
        throw new AssistantError('INVALID_TOOL_INPUT');
      }
      const { model } = await cpq.catalog();
      // The confirmed CPQ contract has no explicit standard-equipment field.
      return {
        kind: name, modelCode: model.code, modelName: model.name, catalogVersion: model.catalogVersion,
        standardEquipment: 'not_available',
      } as const;
    }
    case 'get_available_options': {
      const input = toolDefinitions.get_available_options.inputSchema.safeParse(args);
      if (!input.success) throw new AssistantError('INVALID_TOOL_INPUT');
      const { groupCode } = input.data;
      let group: CatalogGroup | undefined;
      if (groupCode) {
        const catalog = await cpq.catalog();
        const fields = ({ code, label }: CatalogGroup) => ({ code, name: label });
        const matches = resolveReference(groupCode, catalog.groups, fields);
        if (matches.length === 0) throw new AssistantError('GROUP_NOT_FOUND');
        if (matches.length > 1) throw new AmbiguousReferenceError('GROUP_AMBIGUOUS', matches.map(fields));
        group = matches[0];
      }
      const current = await context.evaluate(cpq);
      const options = group
        ? current.evaluation.options.filter(option => option.group === group.code)
        : current.evaluation.options;
      return {
        kind: name, ...configurationData(current), group, options, availabilityMeaning: 'cpq_compatibility',
      } as const;
    }
    case 'get_current_configuration': {
      if (!toolDefinitions.get_current_configuration.inputSchema.safeParse(args).success) {
        throw new AssistantError('INVALID_TOOL_INPUT');
      }
      const current = await context.evaluate(cpq);
      return {
        kind: name, ...configurationData(current),
        selectedProducts: current.evaluation.options.filter(option => option.selected),
      } as const;
    }
    case 'get_configuration_price': {
      if (!toolDefinitions.get_configuration_price.inputSchema.safeParse(args).success) {
        throw new AssistantError('INVALID_TOOL_INPUT');
      }
      const current = await context.evaluate(cpq);
      return { kind: name, ...configurationData(current), pricing: current.evaluation.pricing } as const;
    }
    case 'propose_configuration':
      return proposeConfiguration(cpq, context, args, publicQuestion);
    default:
      throw new AssistantError('OUT_OF_SCOPE');
  }
}

export type Evidence = Awaited<ReturnType<typeof executeTool>>;
