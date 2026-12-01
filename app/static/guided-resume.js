(function () {
  const params = new URLSearchParams(window.location.search);
  const shouldResume = params.get('view') === 'guided' || sessionStorage.getItem('itb-resume-guided') === '1';
  if (!shouldResume) return;

  sessionStorage.removeItem('itb-resume-guided');
  const raw = localStorage.getItem('itb-configuration-state');
  if (!raw) return;

  let state;
  try { state = JSON.parse(raw); } catch (_) { return; }

  let attempts = 0;
  const timer = window.setInterval(async function () {
    attempts += 1;
    const ready = typeof catalog !== 'undefined' && catalog && typeof result !== 'undefined' && result && typeof evaluate === 'function';
    if (!ready) {
      if (attempts > 100) window.clearInterval(timer);
      return;
    }
    window.clearInterval(timer);

    selected = Array.isArray(state.selectedOptions) ? [...state.selectedOptions] : [];
    discounts = state.discounts || { boatPct: 0, accessoriesPct: 0 };
    currentSavedCode = state.currentSavedCode || null;

    const firstName = document.querySelector('#firstName');
    const lastName = document.querySelector('#lastName');
    const company = document.querySelector('#company');
    const configurationName = document.querySelector('#configurationName');
    const boatDiscount = document.querySelector('#boatDiscount');
    const accessoriesDiscount = document.querySelector('#accDiscount');

    if (firstName) firstName.value = state.customer?.firstName || '';
    if (lastName) lastName.value = state.customer?.lastName || '';
    if (company) company.value = state.customer?.company || '';
    if (configurationName) configurationName.value = state.configurationName || '';
    if (boatDiscount) boatDiscount.value = Number(discounts.boatPct || 0);
    if (accessoriesDiscount) accessoriesDiscount.value = Number(discounts.accessoriesPct || 0);

    if (state.language && typeof setLanguage === 'function') setLanguage(state.language);
    if (typeof updateSaveValidation === 'function') updateSaveValidation();
    activeGroup = catalog.groups[0].code;
    await evaluate();

    const welcome = document.querySelector('#welcome');
    const appShell = document.querySelector('#appShell');
    if (welcome) welcome.classList.add('app-hidden');
    if (appShell) appShell.classList.remove('app-hidden');
    window.history.replaceState({}, '', '/');
    window.scrollTo(0, 0);
  }, 50);
})();
