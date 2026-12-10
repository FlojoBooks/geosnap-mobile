// Client management and custom client-specific pricing overrides logic.

function initClients() {
  $('btn-show-clients')?.addEventListener('click', openClientsModal);
  $('btn-close-clients-modal')?.addEventListener('click', closeClientsModal);
  $('btn-add-client')?.addEventListener('click', addClient);
  
  $('session-client-id')?.addEventListener('change', (e) => handleClientDropdownChange(e.target));
  $('modal-session-client-id')?.addEventListener('change', (e) => handleClientDropdownChange(e.target));
  $('edit-session-client-id')?.addEventListener('change', (e) => handleClientDropdownChange(e.target));
  $('btn-quick-add-client-drawer')?.addEventListener('click', () => promptAddNewClient($('session-client-id')));
  $('btn-quick-add-client-modal')?.addEventListener('click', () => promptAddNewClient($('modal-session-client-id')));
  $('btn-quick-add-client-edit')?.addEventListener('click', () => promptAddNewClient($('edit-session-client-id')));

  // Populate selectors at startup
  populateSessionClientSelects();
}

function openClientsModal() {
  state.clientsModalOpen = true;
  state.selectedClientId = null;
  
  $('clients-modal').classList.add('open');
  document.body.classList.add('modal-open');
  
  renderClientsList();
  renderClientDetails(null);
  
  // Close drawer
  closeDrawer();
}

function closeClientsModal() {
  state.clientsModalOpen = false;
  $('clients-modal').classList.remove('open');
  document.body.classList.remove('modal-open');
  
  // Update dropdowns in drawer & session modal
  populateSessionClientSelects();
}

function renderClientsList() {
  const listEl = $('clients-list');
  if (!listEl) return;
  
  const clients = getClients();
  if (!clients.length) {
    listEl.innerHTML = '<p class="muted" style="font-size: 0.8rem; text-align: center; margin-top: 10px;">Geen klanten</p>';
    return;
  }
  
  listEl.innerHTML = clients.map(client => {
    const isActive = client.id === state.selectedClientId;
    return `
      <button class="session-item${isActive ? ' active' : ''}" type="button" style="text-align: left; padding: 8px 10px;" onclick="selectClient('${client.id}')">
        <strong>${escapeHtml(client.name)}</strong>
      </button>
    `;
  }).join('');
}

function selectClient(clientId) {
  state.selectedClientId = clientId;
  renderClientsList();
  
  const clients = getClients();
  const client = clients.find(c => c.id === clientId);
  renderClientDetails(client);
}

function addClient() {
  const inputEl = $('new-client-name');
  const name = inputEl.value.trim();
  
  if (!name) return showToast('Vul een klantnaam in');
  
  const clients = getClients();
  const client = {
    id: uuid(),
    name: name,
    custom_pricing: {}
  };
  
  clients.push(client);
  saveClients(clients);
  
  inputEl.value = '';
  renderClientsList();
  selectClient(client.id);
  showToast('Klant toegevoegd');
}

function deleteClient(clientId) {
  const clients = getClients();
  const client = clients.find(c => c.id === clientId);
  if (!client) return;
  
  const confirmed = window.confirm(`Weet je zeker dat je ${client.name} wilt verwijderen?`);
  if (!confirmed) return;
  
  const updated = clients.filter(c => c.id !== clientId);
  saveClients(updated);
  
  state.selectedClientId = null;
  renderClientsList();
  renderClientDetails(null);
  showToast('Klant verwijderd');
}

function renderClientDetails(client) {
  const paneEl = $('client-detail-pane');
  if (!paneEl) return;
  
  if (!client) {
    paneEl.innerHTML = '<p class="muted" style="text-align: center; margin-top: 50px;">Selecteer een klant om gegevens en tarieven te beheren.</p>';
    return;
  }
  
  const types = getCableTypes();
  const pricing = getCablePricing();
  
  // Options for overriding
  const optionsHtml = types.map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)} (Std: € ${pricing[t].toFixed(2)})</option>`).join('');
  
  // Overrides list
  const overrides = Object.keys(client.custom_pricing || {});
  let overridesHtml = '';
  if (!overrides.length) {
    overridesHtml = '<p class="muted" style="font-size: 0.8rem; margin: 5px 0;">Geen klant-specifieke tarieven ingesteld.</p>';
  } else {
    overridesHtml = overrides.map(type => `
      <div style="display: flex; justify-content: space-between; align-items: center; background: rgba(255,255,255,0.01); border: 1px solid var(--line); padding: 6px 10px; border-radius: 4px; font-size: 0.82rem; margin-bottom: 4px;">
        <span><strong>${escapeHtml(type)}</strong>: € ${client.custom_pricing[type].toFixed(2)}/m</span>
        <button class="secondary danger" style="min-height: 24px; padding: 0 8px; font-size: 0.75rem;" type="button" onclick="removeClientOverride('${client.id}', '${escapeHtml(type)}')">Verwijderen</button>
      </div>
    `).join('');
  }
  
  paneEl.innerHTML = `
    <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--line); padding-bottom: 8px;">
      <h3 style="margin: 0; font-size: 1.05rem;">Klant bewerken</h3>
      <button class="secondary danger" style="min-height: 32px; font-size: 0.8rem;" type="button" onclick="deleteClient('${client.id}')">Klant verwijderen</button>
    </div>
    
    <div style="display: flex; flex-direction: column; gap: 8px; background: rgba(255,255,255,0.02); border: 1px solid var(--line); padding: 12px; border-radius: 6px;">
      <div>
        <label style="font-size: 0.8rem; font-weight: 600; display: block; margin-bottom: 2px;">Klantnaam *</label>
        <input id="client-edit-name" value="${escapeHtml(client.name || '')}" placeholder="Klantnaam" style="width: 100%; height: 36px; background: var(--surface); border: 1px solid var(--line); border-radius: 4px; padding: 0 8px; color: var(--text); font-size: 0.85rem;" />
      </div>

      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">
        <div>
          <label style="font-size: 0.78rem; font-weight: 600; display: block; margin-bottom: 2px;">Contactpersoon</label>
          <input id="client-edit-contact" value="${escapeHtml(client.contact || '')}" placeholder="Contactpersoon" style="width: 100%; height: 34px; background: var(--surface); border: 1px solid var(--line); border-radius: 4px; padding: 0 8px; color: var(--text); font-size: 0.8rem;" />
        </div>
        <div>
          <label style="font-size: 0.78rem; font-weight: 600; display: block; margin-bottom: 2px;">Telefoon</label>
          <input id="client-edit-phone" value="${escapeHtml(client.phone || '')}" placeholder="Telefoon" style="width: 100%; height: 34px; background: var(--surface); border: 1px solid var(--line); border-radius: 4px; padding: 0 8px; color: var(--text); font-size: 0.8rem;" />
        </div>
      </div>

      <div>
        <label style="font-size: 0.78rem; font-weight: 600; display: block; margin-bottom: 2px;">E-mailadres</label>
        <input id="client-edit-email" type="email" value="${escapeHtml(client.email || '')}" placeholder="E-mailadres" style="width: 100%; height: 34px; background: var(--surface); border: 1px solid var(--line); border-radius: 4px; padding: 0 8px; color: var(--text); font-size: 0.8rem;" />
      </div>

      <div>
        <label style="font-size: 0.78rem; font-weight: 600; display: block; margin-bottom: 2px;">Adres / Opmerkingen</label>
        <textarea id="client-edit-notes" rows="2" placeholder="Adres of notities..." style="width: 100%; background: var(--surface); border: 1px solid var(--line); border-radius: 4px; padding: 6px 8px; color: var(--text); font-size: 0.8rem;">${escapeHtml(client.notes || '')}</textarea>
      </div>

      <button class="primary wide" style="min-height: 34px; font-size: 0.82rem; margin-top: 4px;" type="button" onclick="saveClientInfo('${client.id}')">💾 Klantgegevens opslaan</button>
    </div>
    
    <div>
      <h4 style="margin: 0 0 8px 0; font-size: 0.88rem;">Klant-specifieke tarieven (overrides)</h4>
      <div id="client-overrides-list" style="margin-bottom: 12px;">
        ${overridesHtml}
      </div>
    </div>
    
    <div style="border-top: 1px solid var(--line); padding-top: 12px;">
      <h4 style="margin: 0 0 8px 0; font-size: 0.88rem;">Tarief overschrijven / toevoegen</h4>
      <div style="display: grid; grid-template-columns: 1fr 100px; gap: 8px; margin-bottom: 8px;">
        <select id="override-cable-type" style="height: 36px; background: var(--surface); border: 1px solid var(--line); border-radius: 4px; padding: 0 6px; color: var(--text); font-size: 0.8rem;">
          ${optionsHtml}
        </select>
        <input id="override-cable-price" type="number" step="0.01" min="0" placeholder="Prijs/m" style="height: 36px; background: var(--surface); border: 1px solid var(--line); border-radius: 4px; padding: 0 6px; color: var(--text); font-size: 0.8rem;" />
      </div>
      <button id="btn-save-override" class="secondary wide" style="min-height: 32px; font-size: 0.8rem;" type="button" onclick="addClientOverride('${client.id}')">Tarief opslaan</button>
    </div>
  `;
}

function saveClientInfo(clientId) {
  const nameInput = $('client-edit-name');
  if (!nameInput) return;
  const newName = nameInput.value.trim();
  if (!newName) return showToast('Vul een klantnaam in');

  const clients = getClients();
  const client = clients.find(c => c.id === clientId);
  if (!client) return;

  client.name = newName;
  client.contact = $('client-edit-contact') ? $('client-edit-contact').value.trim() : '';
  client.phone = $('client-edit-phone') ? $('client-edit-phone').value.trim() : '';
  client.email = $('client-edit-email') ? $('client-edit-email').value.trim() : '';
  client.notes = $('client-edit-notes') ? $('client-edit-notes').value.trim() : '';

  saveClients(clients);
  renderClientsList();
  populateSessionClientSelects(client.id);

  if (state.session && state.session.client_id === clientId) {
    const quoteInput = $('quote-client-name');
    if (quoteInput) quoteInput.value = newName;
    if (typeof updateActiveSessionDisplay === 'function') updateActiveSessionDisplay();
  }

  showToast('Klantgegevens opgeslagen');
}

function addClientOverride(clientId) {
  const typeSelect = $('override-cable-type');
  const priceInput = $('override-cable-price');
  
  if (!typeSelect || !priceInput) return;
  
  const type = typeSelect.value;
  const price = parseFloat(priceInput.value);
  
  if (isNaN(price) || price < 0) return showToast('Vul een geldige prijs in');
  
  const clients = getClients();
  const client = clients.find(c => c.id === clientId);
  if (!client) return;
  
  if (!client.custom_pricing) client.custom_pricing = {};
  client.custom_pricing[type] = price;
  
  saveClients(clients);
  renderClientDetails(client);
  showToast('Tarief-override opgeslagen');
}

function removeClientOverride(clientId, type) {
  const clients = getClients();
  const client = clients.find(c => c.id === clientId);
  if (!client) return;
  
  if (client.custom_pricing && client.custom_pricing[type] !== undefined) {
    delete client.custom_pricing[type];
    saveClients(clients);
    renderClientDetails(client);
    showToast('Tarief-override verwijderd');
  }
}

function promptAddNewClient(targetSelectEl) {
  const name = window.prompt('Vul de naam van de nieuwe klant in:');
  if (!name || !name.trim()) {
    if (targetSelectEl && targetSelectEl.dataset.prevVal !== undefined) {
      targetSelectEl.value = targetSelectEl.dataset.prevVal;
    }
    return;
  }
  const cleanName = name.trim();
  const clients = getClients();
  const newClient = {
    id: uuid(),
    name: cleanName,
    custom_pricing: {}
  };
  clients.push(newClient);
  saveClients(clients);
  populateSessionClientSelects(newClient.id);
  renderClientsList();
  showToast(`Klant "${cleanName}" toegevoegd`);
}

function handleClientDropdownChange(selectEl) {
  if (selectEl.value === '__new__') {
    promptAddNewClient(selectEl);
  } else {
    selectEl.dataset.prevVal = selectEl.value;
    if (selectEl.id === 'session-client-id' || selectEl.id === 'modal-session-client-id') {
      const other = selectEl.id === 'session-client-id' ? $('modal-session-client-id') : $('session-client-id');
      if (other) {
        other.value = selectEl.value;
        other.dataset.prevVal = selectEl.value;
      }
    }
  }
}

function populateSessionClientSelects(selectedId) {
  const sessionSelect = $('session-client-id');
  const modalSelect = $('modal-session-client-id');
  const editSelect = $('edit-session-client-id');
  const clients = getClients();

  let optionsHtml = '<option value="">-- Geen klant (Standaard tarieven) --</option>';
  optionsHtml += clients.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  optionsHtml += '<option value="__new__">➕ Nieuwe klant toevoegen...</option>';

  [sessionSelect, modalSelect, editSelect].forEach(selectEl => {
    if (!selectEl) return;
    const currentVal = selectedId !== undefined ? selectedId : (selectEl.value || (state.session && state.session.client_id) || '');
    selectEl.innerHTML = optionsHtml;
    selectEl.value = currentVal;
    selectEl.dataset.prevVal = selectEl.value;
  });

  if (typeof populateSessionFilterClientSelect === 'function') {
    populateSessionFilterClientSelect();
  }
}
