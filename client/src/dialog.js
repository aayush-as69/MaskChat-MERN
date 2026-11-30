// Accessible replacement for window.prompt/confirm using the native <dialog> element (focus trap + Esc handled by the browser).
export function askUser({ title, message = '', input = false, defaultValue = '', confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'ask-dialog';
    dialog.setAttribute('aria-labelledby', 'ask-title');
    const form = document.createElement('form'); form.method = 'dialog';
    const h = document.createElement('h3'); h.id = 'ask-title'; h.textContent = title;
    const p = document.createElement('p'); p.textContent = message;
    form.append(h, p);
    let field = null;
    if (input) { field = document.createElement('textarea'); field.value = defaultValue; field.maxLength = 1500; field.setAttribute('aria-label', title); form.append(field); }
    const row = document.createElement('div'); row.className = 'ask-actions';
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'btn btn-ghost'; cancel.textContent = 'Cancel';
    const ok = document.createElement('button'); ok.type = 'submit'; ok.className = `btn btn-primary${danger ? ' btn-danger' : ''}`; ok.textContent = confirmLabel;
    row.append(cancel, ok); form.append(row); dialog.append(form);
    let result = input ? null : false;
    cancel.addEventListener('click', () => dialog.close());
    form.addEventListener('submit', () => { result = input ? field.value : true; });
    dialog.addEventListener('close', () => { dialog.remove(); resolve(result); });
    document.body.append(dialog); dialog.showModal();
    (field || ok).focus();
  });
}
