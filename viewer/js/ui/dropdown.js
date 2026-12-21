// Dropdown visibility helper.

export function toggleDropdown(menuEl) {
  if (!menuEl) return;
  const isHidden = menuEl.classList.contains('hidden');
  document.querySelectorAll('.dropdown-menu').forEach((m) => m.classList.add('hidden'));
  if (isHidden) {
    menuEl.classList.remove('hidden');
  }
}

export function closeAllDropdowns() {
  document.querySelectorAll('.dropdown-menu').forEach((m) => m.classList.add('hidden'));
}

