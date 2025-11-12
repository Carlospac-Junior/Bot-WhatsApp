// Cliente do lado do browser que chama a API do servidor Node
// Detecta porta dinâmica passada pelo Electron
let apiPort = 3000;
if (window && window.process && window.process.argv) {
  const portArg = window.process.argv.find(arg => arg.startsWith('--api-port='));
  if (portArg) {
    apiPort = portArg.split('=')[1];
  }
}
const apiBase = `http://localhost:${apiPort}`;
document.addEventListener('DOMContentLoaded', () => {
  const botForm = document.getElementById('botForm');
  const output = document.getElementById('output');
  const qrImg = document.getElementById('qrImg');

  function setQrStatusUI(ready) {
    if (ready) {
      // Esconde QR, mostra status ativo e botão desconectar
      if (qrImg) qrImg.style.display = 'none';
      output.innerHTML = '<span style="color:green;font-weight:bold">Ativo</span>';
      let logoutBtn = document.getElementById('logoutBtn');
      if (logoutBtn) logoutBtn.style.display = '';
      let reconnectBtn = document.getElementById('reconnectBtn');
      if (reconnectBtn) reconnectBtn.remove();
    } else {
      // Mostra QR, esconde status ativo e botão desconectar
      if (qrImg) qrImg.style.display = '';
      let logoutBtn = document.getElementById('logoutBtn');
      if (logoutBtn) logoutBtn.style.display = 'none';
      output.innerHTML = 'Aguardando QR...';
      // cria botão reconectar se não existir
      let reconnectBtn = document.getElementById('reconnectBtn');
      if (!reconnectBtn) {
        reconnectBtn = document.createElement('button');
        reconnectBtn.id = 'reconnectBtn';
        reconnectBtn.textContent = 'Reconectar';
        reconnectBtn.style.marginTop = '8px';
        output.appendChild(reconnectBtn);
        reconnectBtn.addEventListener('click', async () => {
          reconnectBtn.disabled = true;
          reconnectBtn.textContent = 'Reiniciando...';
          try {
            await fetch(`${apiBase}/logout`, { method: 'POST', headers: { 'Content-Type':'application/json' }, body: JSON.stringify({ reconnect: true }) });
            output.innerHTML = 'Aguardando novo QR...';
            let qrReady = false;
            const retry = setInterval(async () => {
              const st = await fetchStatus();
              if (st.ready) {
                clearInterval(retry);
                setQrStatusUI(true);
                qrReady = true;
                return;
              }
              // Tenta buscar o QR
              try {
                const res = await fetch(`${apiBase}/qr`);
                if (res.ok) {
                  const data = await res.json();
                  if (data.qr && qrImg) {
                    qrImg.src = data.qr;
                  }
                }
              } catch (e) {
                // QR ainda não disponível
              }
            }, 2000);
          } catch (e) {
            console.error('Erro ao reconectar', e);
            output.innerText = 'Erro ao reconectar.';
          } finally {
            reconnectBtn.disabled = false;
            reconnectBtn.textContent = 'Reconectar';
          }
        });
      }
    }
  }

  async function fetchStatus() {
    try {
  const res = await fetch(`${apiBase}/status`);
      const data = await res.json();
      return data;
    } catch (e) {
      console.error('Erro ao buscar status:', e);
      return { ready: false };
    }
  }

  async function refreshQr() {
    try {
  const res = await fetch(`${apiBase}/qr`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.qr && qrImg) {
        qrImg.src = data.qr;
      }
    } catch (e) {
      // QR pode não estar pronto
    }
  }

  // tentar atualizar QR a cada 3s até que cliente esteja pronto
  const qrInterval = setInterval(async () => {
    const st = await fetchStatus();
    setQrStatusUI(st.ready);
    if (st.ready) {
      clearInterval(qrInterval);
      return;
    }
    await refreshQr();
  }, 3000);

  // logout button handler
  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      try {
  await fetch(`${apiBase}/logout`, { method: 'POST', headers: { 'Content-Type':'application/json' }, body: JSON.stringify({ reconnect: false }) });
        qrImg.src = '';
        setQrStatusUI(false);
      } catch (e) {
        console.error('Erro ao deslogar', e);
        output.innerText = 'Erro ao deslogar. Veja console.';
      }
    });
  }
  // Inicializa UI de acordo com status atual
  fetchStatus().then(st => setQrStatusUI(st.ready));

  if (botForm) {
    botForm.onsubmit = async function (e) {
      e.preventDefault();
      const interval = document.getElementById('interval').value;
      const message = document.getElementById('message').value;
      const numero = document.getElementById('numero') ? document.getElementById('numero').value : '';
      const sendByTag = document.getElementById('sendByTag') ? document.getElementById('sendByTag').value.trim() : '';
      const sendByName = document.getElementById('sendByName') ? document.getElementById('sendByName').value.trim() : '';

      if (!message || (!numero && !sendByTag && !sendByName)) {
        output.innerText = 'Número, tag ou nome e mensagem são obrigatórios.';
        return;
      }

      const sendAll = document.getElementById('sendAll') ? document.getElementById('sendAll').checked : false;

      if (interval && Number(interval) > 0) {
        // schedule
        const payload = { message, minutes: Number(interval) };
        if (sendByName) payload.name = sendByName;
        else if (sendByTag) payload.tag = sendByTag;
        else if (sendAll) payload.all = true;
        else payload.numbers = [numero];
        
  const res = await fetch(`${apiBase}/schedule`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (data.ok) output.innerText = `Agendado (id: ${data.scheduleId})`;
        else output.innerText = `Erro: ${data.error || 'não foi possível agendar'}`;
      } else {
        // send once
        const payload = { message };
        if (sendByName) payload.name = sendByName;
        else if (sendByTag) payload.tag = sendByTag;
        else payload.number = numero;
        
  const res = await fetch(`${apiBase}/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (data.ok) output.innerText = 'Mensagem enviada com sucesso.';
        else output.innerText = `Erro: ${data.error || 'não foi possível enviar'}`;
      }
    };
  }

    // recipients management
  const recipientsList = document.getElementById('recipientsList');

    async function loadRecipients() {
      try {
        const res = await fetch(`${apiBase}/recipients`);
        const data = await res.json();
        if (recipientsList) recipientsList.innerHTML = '';
        (data.recipients || []).forEach(r => {
          const li = document.createElement('li');
          li.textContent = `${r.name || r.number} - ${r.number}`;
          if (r.tags && r.tags.length) li.textContent += ` [${r.tags.join(',')}]`;
          const btn = document.createElement('button');
          btn.textContent = 'Remover';
          btn.addEventListener('click', async () => {
            await fetch(`${apiBase}/recipients`, {
              method: 'DELETE', 
              headers: {'Content-Type':'application/json'}, 
              body: JSON.stringify({ number: r.number }) 
            });
            loadRecipients();
          });
          li.appendChild(btn);
          if (recipientsList) recipientsList.appendChild(li);
        });
        // also populate contacts panel if present
        const contactsList = document.getElementById('contactsList');
        if (contactsList) {
          contactsList.innerHTML = '';
          (data.recipients || []).forEach(r => {
            const li = document.createElement('li');
            li.className = 'recipient-item';
            const left = document.createElement('div');
            left.innerHTML = `<strong>${r.name || r.number}</strong><div class="meta">${r.number}${r.tags && r.tags.length ? ' • ' + r.tags.join(',') : ''}</div>`;
            const right = document.createElement('div');
            const removeBtn = document.createElement('button');
            removeBtn.className = 'small ghost';
            removeBtn.textContent = 'Remover';
            removeBtn.addEventListener('click', async () => {
              await fetch(`${apiBase}/recipients`, { method: 'DELETE', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ number: r.number }) });
              loadRecipients();
            });
            right.appendChild(removeBtn);
            li.appendChild(left);
            li.appendChild(right);
            contactsList.appendChild(li);
          });
        }
      } catch (e) {
        console.error('Erro carregando recipients', e);
      }
    }

    // legacy handlers for alternate inputs were removed to keep the client code small
    const schedulesList = document.getElementById('schedulesList');

    async function loadSchedules() {
      try {
  const res = await fetch(`${apiBase}/schedules`);
        const data = await res.json();
        const schedulesList = document.getElementById('schedulesList');
        if (!schedulesList) return;
        
        schedulesList.innerHTML = '';
        (data.schedules || []).forEach(s => {
          const li = document.createElement('li');
          const status = s.completed ? '✅ Concluído' : (s.active ? '▶️ Ativo' : '⏸️ Pausado');
          const progresso = `${s.nextIndex}/${s.numbers?.length || 0}`;
          li.textContent = `${s.id}: ${progresso} • ${status} • "${s.message}" a cada ${s.minutes}min`;

          if (!s.completed) {
            const toggleBtn = document.createElement('button');
            toggleBtn.textContent = s.active ? 'Pausar' : 'Retomar';
            toggleBtn.addEventListener('click', async () => {
              const action = s.active ? '/schedule/pause' : '/schedule/resume';
              await fetch(`${apiBase}${action}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ scheduleId: s.id })
              });
              loadSchedules();
            });
            li.appendChild(toggleBtn);
          }

          const delBtn = document.createElement('button');
          delBtn.textContent = 'Excluir';
          delBtn.addEventListener('click', async () => {
            await fetch(`${apiBase}/unschedule`, {
              method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scheduleId: s.id })
            });
            loadSchedules();
          });
          li.appendChild(delBtn);
          schedulesList.appendChild(li);
        });
      } catch (e) {
        console.error('Erro carregando schedules', e);
      }
    }

    // initial load
    loadRecipients();
    loadSchedules();
    // start polling recipients to keep the UI updated in near real-time
    let recipientsPoll = setInterval(loadRecipients, 5000);
    // pause polling when tab not visible to save resources
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        clearInterval(recipientsPoll);
        recipientsPoll = null;
      } else {
        if (!recipientsPoll) recipientsPoll = setInterval(loadRecipients, 5000);
      }
    });
    // clear on unload
    window.addEventListener('beforeunload', () => { if (recipientsPoll) clearInterval(recipientsPoll); });
    // --- New handlers to match current HTML structure ---
    const scheduleBtnNew = document.getElementById('scheduleBtn');
    const importContactsBtn = document.getElementById('importContactsBtn');
    const fileInput = document.getElementById('fileInput');
    const addContactsBtn = document.getElementById('addContactsBtn');
    const nomeContato = document.getElementById('nome-contato');
    const numeroContato = document.getElementById('numero-contato');
    const contactsTextarea = document.getElementById('contacts');

    function parseContactsText(text) {
      if (!text) return [];
      return text.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean);
    }

    if (scheduleBtnNew) {
      scheduleBtnNew.addEventListener('click', async (e) => {
        e.preventDefault();
        const intervalVal = document.getElementById('interval') ? document.getElementById('interval').value : '';
        const interval = intervalVal ? Number(intervalVal) : 0;
        const message = document.getElementById('message') ? document.getElementById('message').value.trim() : '';
        
        if (!message) {
          if (output) output.innerText = 'Preencha a mensagem antes de agendar.';
          return;
        }

        // gather recipients from server-side saved list
        let numbers = [];
        try {
            const res = await fetch(`${apiBase}/recipients`);
            const data = await res.json();
            numbers = (data.recipients || []).map(r => r.number);
        } catch (err) {
          console.warn('Não foi possível carregar recipients do servidor', err);
        }

        // also include any numbers typed in the textarea
        if (contactsTextarea && contactsTextarea.value.trim()) {
          const parsed = parseContactsText(contactsTextarea.value);
          numbers = Array.from(new Set(numbers.concat(parsed)));
        }

        if (!numbers || numbers.length === 0) {
          if (output) output.innerText = 'Nenhum contato encontrado para enviar. Importe ou adicione contatos.';
          return;
        }

        const payload = { message, numbers };
        if (interval && Number(interval) > 0) payload.minutes = Number(interval);

        try {
            const res = await fetch(`${apiBase}/schedule`, {
              method: 'POST', 
              headers: { 'Content-Type': 'application/json' }, 
              body: JSON.stringify(payload)
            });
          const data = await res.json();
          
          if (data.ok) {
            if (output) output.innerText = `Agendado com sucesso (id: ${data.scheduleId || 'n/a'})`;
            loadSchedules();
          } else {
            if (output) output.innerText = `Erro ao agendar: ${data.error || 'unknown'}`;
          }
        } catch (err) {
          console.error('Erro criando agendamento', err);
          if (output) output.innerText = 'Erro ao criar agendamento. Veja console.';
        }
      });
    }

    if (importContactsBtn) {
      importContactsBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        // prefer file input upload to server if file selected
        if (fileInput && fileInput.files && fileInput.files.length > 0) {
          const f = fileInput.files[0];
          const form = new FormData();
          form.append('file', f);
          try {
            const res = await fetch(`${apiBase}/import`, { method: 'POST', body: form });
            const data = await res.json();
            if (data.ok) {
              alert(`Importados ${data.added || 0} contatos`);
                await loadRecipients();
            } else alert('Erro na importação: ' + (data.error || 'unknown'));
          } catch (err) {
            console.error('Erro enviando arquivo', err);
            alert('Erro ao enviar arquivo');
          }
          return;
        }
        // fallback: parse textarea and add contacts one by one
        if (contactsTextarea && contactsTextarea.value.trim()) {
          const parsed = parseContactsText(contactsTextarea.value);
          let added = 0;
          for (const num of parsed) {
            try {
              await fetch(`${apiBase}/recipients`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ number: num }) });
              added++;
            } catch (e) { console.warn('erro adicionando', num, e); }
          }
          alert(`Adicionados ${added} contatos a partir do textarea`);
            await loadRecipients();
        } else {
          alert('Selecione um arquivo ou preencha a lista de contatos.');
        }
      });
    }

    if (addContactsBtn) {
      addContactsBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        const name = nomeContato ? nomeContato.value.trim() : '';
        let number = numeroContato ? numeroContato.value.trim() : '';
        if (!number) {
          alert('Informe o número do contato.');
          return;
        }
        // normalize: keep only digits
        const normalized = number.replace(/\D/g, '');
        if (normalized.length < 6) {
          alert('Número muito curto. Verifique e tente novamente.');
          return;
        }
        // disable button while sending
        addContactsBtn.disabled = true;
        const prevText = addContactsBtn.textContent;
        addContactsBtn.textContent = 'Adicionando...';
        try {
          const res = await fetch(`${apiBase}/recipients`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ number: normalized, name }) });
          const data = await res.json();
          if (data && data.ok) {
            if (nomeContato) nomeContato.value = '';
            if (numeroContato) numeroContato.value = '';
            if (output) output.innerText = 'Contato adicionado.';
              await loadRecipients();
          } else {
            alert('Erro ao adicionar contato');
          }
        } catch (err) {
          console.error('Erro ao adicionar contato', err);
          alert('Erro ao adicionar contato');
        } finally {
          addContactsBtn.disabled = false;
          addContactsBtn.textContent = prevText;
        }
      });
    }
    // history UI
    const historyBox = document.getElementById('historyBox');
    const refreshHistory = document.getElementById('refreshHistory');
    const clearHistory = document.getElementById('clearHistory');

    async function loadHistory() {
      try {
  const res = await fetch(`${apiBase}/history?limit=200`);
        const data = await res.json();
        if (!historyBox) return;
        historyBox.innerHTML = '';
        (data.history || []).reverse().forEach(h => {
          const d = document.createElement('div');
          d.style.padding = '6px 4px';
          d.style.borderBottom = '1px solid rgba(0,0,0,0.04)';
          d.innerHTML = `<strong>${h.name || h.number}</strong> ▸ ${h.message} <div class="meta">${h.timestamp} • ${h.ok ? 'OK' : 'ERR'} ${h.error ? '- ' + h.error : ''}</div>`;
          historyBox.appendChild(d);
        });
      } catch (e) { console.error('Erro carregando history', e); }
    }

    if (refreshHistory) refreshHistory.addEventListener('click', loadHistory);
    if (clearHistory) clearHistory.addEventListener('click', async () => {
      if (!confirm('Limpar histórico?')) return;
  await fetch(`${apiBase}/history/clear`, { method: 'POST' });
      loadHistory();
    });
    loadHistory();

    // --- SSE (tempo real) ---
    try {
  const ev = new EventSource(`${apiBase}/events`);
      ev.addEventListener('init', (e) => {
        try {
          const data = JSON.parse(e.data);
          // estado inicial já foi carregado, opcionalmente poderíamos usar
        } catch (_) {}
      });
      ev.addEventListener('recipients', (e) => {
        // recarrega recipients de forma simples (pouca frequência)
        loadRecipients();
      });
      ev.addEventListener('schedule', (e) => {
        loadSchedules();
      });
      ev.addEventListener('history', (e) => {
        // atualização incremental: apenas recarrega lista (simples)
        loadHistory();
      });
    } catch (err) {
      console.warn('SSE não disponível', err);
    }
    // contacts panel toggle
    const toggleContacts = document.getElementById('toggleContacts');
    const contactsPanel = document.getElementById('contactsPanel');
    if (toggleContacts && contactsPanel) {
      toggleContacts.addEventListener('click', () => {
        const minimized = contactsPanel.classList.toggle('minimized');
        toggleContacts.textContent = minimized ? 'Maximizar' : 'Minimizar';
      });
    }
    const clearContacts = document.getElementById('clearContacts');
    if (clearContacts) {
      clearContacts.addEventListener('click', async () => {
        if (!confirm('Tem certeza que deseja limpar todos os contatos? Essa ação não pode ser desfeita.')) return;
        try {
          const res = await fetch(`${apiBase}/recipients/clear`, { method: 'POST' });
          const data = await res.json();
          if (data.ok) {
            loadRecipients();
            alert('Contatos limpos.');
          } else alert('Erro ao limpar contatos');
        } catch (e) {
          console.error('Erro limpando contatos', e);
          alert('Erro ao limpar contatos');
        }
      });
    }
});