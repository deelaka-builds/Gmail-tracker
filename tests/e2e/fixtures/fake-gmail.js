/* Behaviour of the Gmail stand-in. State lives in localStorage of the (routed) mail.google.com origin. */
(() => {
  const ME = 'me@example.com';
  const UNDO_MS = 5000;
  const $ = (s, r = document) => r.querySelector(s);
  const load = (k) => JSON.parse(localStorage.getItem(k) || '[]');
  const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
  window.__fg = { load, save };

  // ---------- views ----------
  function proxied(html) {
    // Gmail shows every remote image through its image proxy. The real proxy path is an opaque signed
    // token; here it carries the original URL (base64url) so the test proxy can fetch it. Gmail also
    // keeps the original URL after '#', as here.
    return html.replace(/<img([^>]*?)src="(https?:[^"]+)"/g, (_m, pre, src) => `<img${pre}src="https://ci3.googleusercontent.com/meips/${btoa(src).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}=s0-d-e1-ft#${src}"`);
  }
  function fmtTitle(ms) {
    const d = new Date(ms);
    return d.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  function render() {
    const main = $('#main');
    const hash = location.hash || '#inbox';
    const sent = load('fg.sent').filter((m) => !m.pending);
    if (hash.startsWith('#sent/')) {
      const tid = hash.slice(6);
      const msgs = sent.filter((m) => m.legacyThreadId === tid);
      document.title = `${msgs[0]?.subject || 'Conversation'} - ${ME} - Gmail`;
      main.innerHTML = `<div class="nH if"><h2 class="hP" data-legacy-thread-id="${tid}" data-thread-perm-id="thread-f:${tid}">${esc(msgs[0]?.subject || '')}</h2>
        ${msgs.map((m) => `<div class="adn ads" data-message-id="#msg-f:${m.id}" data-legacy-message-id="${m.id}">
          <div class="gE"><span class="gD" email="${m.from || ME}" name="${m.from ? esc(m.from) : 'Me'}">${m.from ? esc(m.from) : 'Me'}</span> to ${m.to.map((r) => esc(r.email)).join(', ')} <span class="g3" title="${fmtTitle(m.at)}">${fmtTitle(m.at)}</span></div>
          <div class="a3s aiL">${m.plain ? `<div dir="ltr">${esc(m.text)}</div>` : proxied(m.html)}</div></div>`).join('')}
        <div class="AO" id="replyArea"><span class="T-I" role="button" id="replyBtn">Reply</span> <span class="T-I" role="button" id="fwdBtn">Forward</span></div></div>`;
      $('#replyBtn').onclick = () => openCompose({ inline: true, to: msgs[0].to, subject: 'Re: ' + msgs[0].subject, threadId: tid, html: '' });
      $('#fwdBtn').onclick = () => {
        const m = msgs[msgs.length - 1];
        openCompose({ inline: true, to: [], subject: 'Fwd: ' + m.subject, threadId: null, html: `<br><div class="gmail_quote">---------- Forwarded message ---------<br>From: Me &lt;${ME}&gt;<br><br>${m.html}</div>` });
      };
      return;
    }
    if (hash === '#sent') {
      document.title = `Sent Mail - ${ME} - Gmail`;
      const rows = [...sent].reverse();
      main.innerHTML = `<div class="ae4 UI" gh="tl"><table class="F cf zt"><tbody>${rows.map((m) => `<tr class="zA yO" role="row" data-tid="${m.legacyThreadId}">
        <td class="yX xY"><div class="yW">To: ${m.to.map((r) => `<span email="${esc(r.email)}" name="${esc(r.email.split('@')[0])}">${esc(r.email.split('@')[0])}</span>`).join(', ')}</div></td>
        <td class="xY a4W"><div class="xS"><div class="xT"><div class="y6"><span class="bog"><span data-thread-id="#thread-f:${m.threadId}" data-legacy-thread-id="${m.legacyThreadId}">${esc(m.subject || '(no subject)')}</span></span></div></div></div></td>
        <td class="xW xY"><span title="${fmtTitle(m.at)}">${new Date(m.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span></td></tr>`).join('')}</tbody></table></div>`;
      for (const tr of main.querySelectorAll('tr.zA')) tr.addEventListener('click', () => (location.hash = '#sent/' + tr.dataset.tid));
      return;
    }
    if (hash === '#drafts') {
      document.title = `Drafts - ${ME} - Gmail`;
      const drafts = load('fg.drafts');
      main.innerHTML = `<table class="F"><tbody>${drafts.map((d) => `<tr class="zA draft" role="row" data-draft="${d.draftId}"><td class="xY"><div class="yW"><span class="draftlabel">Draft</span></div></td><td class="xY"><span class="bog">${esc(d.subject)}</span></td></tr>`).join('')}</tbody></table>`;
      for (const tr of main.querySelectorAll('tr.draft')) tr.addEventListener('click', () => {
        const d = load('fg.drafts').find((x) => x.draftId === tr.dataset.draft);
        save('fg.drafts', load('fg.drafts').filter((x) => x.draftId !== d.draftId));
        openCompose(d);
      });
      return;
    }
    document.title = `Inbox - ${ME} - Gmail`;
    main.innerHTML = '<div gh="tl"><table class="F"><tbody></tbody></table><p>No new mail.</p></div>';
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  }

  // ---------- compose ----------
  let plainTextMode = localStorage.getItem('fg.plain') === '1';

  function chipsHtml(field, list) {
    return list.filter((r) => r.type === field).map((r) => `<div class="afV" data-hovercard-id="${esc(r.email)}">${esc(r.email)}</div>`).join('');
  }
  function openCompose(init = {}) {
    const draftId = init.draftId || 'r-' + hex(6);
    const to = init.to || [];
    const html = `<div class="nH Hd" role="dialog" aria-label="New Message"><div class="AD"><div class="M9">
      <div class="hdr"><span>New Message</span><span><span role="button" aria-label="Save &amp; close" class="close">✕</span></span></div>
      <form class="bAs" method="POST"><input type="hidden" name="draft" value="#msg-a:${draftId}"><input type="hidden" name="composeid" value="${hex(3)}"><input type="hidden" name="from" value="${ME}"></form>
      <table><tbody>
        <tr class="bzf"><td><div name="to" class="aH9">${chipsHtml('to', to)}<input aria-label="To recipients" class="rcpt"></div></td></tr>
        <tr class="bzf"><td><div name="cc" class="aH9">${chipsHtml('cc', to)}<input aria-label="CC recipients" class="rcpt"></div></td></tr>
        <tr class="bzf"><td><div name="bcc" class="aH9">${chipsHtml('bcc', to)}<input aria-label="BCC recipients" class="rcpt"></div></td></tr>
      </tbody></table>
      <input name="subjectbox" class="aoT" placeholder="Subject" value="${esc(init.subject || '')}">
      <div class="Am Al editable LW-avf" contenteditable="true" role="textbox" aria-label="Message Body" g_editable="true" tabindex="1">${init.html || ''}</div>
      <table><tbody><tr class="btC"><td class="gU Up"><div class="dC">
        <div class="T-I J-J5-Ji aoO v7 T-I-atl L3" role="button" tabindex="1" data-tooltip="Send ‪(Ctrl-Enter)‬" aria-label="Send ‪(Ctrl-Enter)‬">Send</div><div class="T-I J-J5-Ji hG T-I-atl L3" role="button" aria-label="More send options" data-tooltip="More send options">▾</div>
      </div></td><td class="gU a0z"><div role="button" aria-label="More options" class="moreopts">⋮</div></td><td class="gU og"><div role="button" aria-label="Discard draft ‪(Ctrl-Shift-D)‬" class="discard">🗑</div></td></tr></tbody></table>
    </div></div></div>`;
    const holder = document.createElement('div');
    holder.innerHTML = html;
    const dlg = holder.firstElementChild;
    dlg.dataset.draftId = draftId;
    dlg.dataset.threadId = init.threadId || '';
    if (init.inline && $('#replyArea')) $('#replyArea').append(dlg);
    else $('#composes').append(dlg);
    wire(dlg);
    return dlg;
  }

  function recipientsOf(dlg) {
    const out = [];
    for (const field of ['to', 'cc', 'bcc']) {
      const box = dlg.querySelector(`div[name=${field}]`);
      chipify(box);
      for (const c of box.querySelectorAll('[data-hovercard-id]')) out.push({ email: c.getAttribute('data-hovercard-id'), type: field });
    }
    return out;
  }
  function chipify(box) {
    const input = box.querySelector('input');
    for (const part of input.value.split(/[,;\s]+/).filter(Boolean)) {
      const chip = document.createElement('div');
      chip.className = 'afV';
      chip.setAttribute('data-hovercard-id', part.toLowerCase());
      chip.textContent = part;
      box.insertBefore(chip, input);
    }
    input.value = '';
  }

  function snapshot(dlg) {
    const body = dlg.querySelector('[contenteditable]');
    return {
      draftId: dlg.dataset.draftId,
      threadId: dlg.dataset.threadId || null,
      to: recipientsOf(dlg),
      subject: dlg.querySelector('input[name=subjectbox]').value,
      html: body.innerHTML,
      text: body.innerText,
    };
  }

  function toast(html, ms = UNDO_MS + 1000) {
    const t = $('#toast');
    t.innerHTML = html;
    $('#toastWrap').classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => $('#toastWrap').classList.remove('show'), ms);
    return t;
  }

  function send(dlg, scheduledAt = null, confirmed = false) {
    const snap = snapshot(dlg);
    if (!snap.subject && !confirmed && snap.to.length) {
      const a = document.createElement('div');
      a.className = 'alert';
      a.setAttribute('role', 'alertdialog');
      a.innerHTML = 'Send this message without a subject or text in the body? <span role="button" class="ok">OK</span> <span role="button" class="cancel">Cancel</span>';
      a.querySelector('.ok').onclick = () => { a.remove(); send(dlg, scheduledAt, true); };
      a.querySelector('.cancel').onclick = () => a.remove();
      document.body.append(a);
      return;
    }
    if (!snap.to.length) {
      const a = document.createElement('div');
      a.className = 'alert';
      a.setAttribute('role', 'alertdialog');
      a.innerHTML = 'Please specify at least one recipient. <span role="button" class="ok">OK</span>';
      a.querySelector('.ok').onclick = () => a.remove();
      document.body.append(a);
      return;
    }
    const legacyThreadId = snap.threadId || hex(8);
    const rec = {
      id: hex(8), threadId: hex(8), legacyThreadId, draftId: snap.draftId, to: snap.to, subject: snap.subject,
      // Gmail turns the editor content into the email body at this moment; plain-text mode drops images and markup.
      html: plainTextMode ? '' : snap.html, plain: plainTextMode, text: snap.text,
      at: Date.now(), scheduledAt, pending: true,
    };
    const all = load('fg.sent');
    all.push(rec);
    save('fg.sent', all);
    dlg.remove();
    const t = toast(scheduledAt
      ? `Send scheduled for ${new Date(scheduledAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} <span id="link_undo" role="link" tabindex="0">Undo</span>`
      : `Message sent <span id="link_undo" role="link" tabindex="0">Undo</span> <span id="link_vsm" role="link" tabindex="0" param="${rec.legacyThreadId}">View message</span>`);
    const timer = setTimeout(() => {
      const list = load('fg.sent');
      const r = list.find((x) => x.id === rec.id);
      if (r) {
        r.pending = false;
        save('fg.sent', list);
        window.__fgDelivered = (window.__fgDelivered || []).concat(rec.id);
        render();
      }
    }, UNDO_MS);
    $('#link_undo', t).onclick = () => {
      clearTimeout(timer);
      save('fg.sent', load('fg.sent').filter((x) => x.id !== rec.id));
      toast('Sending undone.', 2000);
      openCompose({ draftId: snap.draftId, to: snap.to, subject: snap.subject, html: snap.html, threadId: snap.threadId });
    };
    const vsm = $('#link_vsm', t);
    if (vsm) vsm.onclick = () => (location.hash = '#sent/' + rec.legacyThreadId);
  }

  function menu(items, anchor) {
    document.querySelectorAll('[role=menu]').forEach((m) => m.remove());
    const m = document.createElement('div');
    m.setAttribute('role', 'menu');
    for (const it of items) {
      const el = document.createElement('div');
      el.setAttribute('role', it.checkbox ? 'menuitemcheckbox' : 'menuitem');
      if (it.checkbox) el.setAttribute('aria-checked', String(!!it.checked));
      el.className = 'J-N';
      el.textContent = it.label;
      el.onclick = () => {
        m.remove();
        it.run();
      };
      m.append(el);
    }
    document.body.append(m);
    return m;
  }

  function scheduleDialog(dlg) {
    const d = document.createElement('div');
    d.setAttribute('role', 'dialog');
    d.className = 'sched';
    const now = new Date();
    const tomorrow8 = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 8, 0);
    const tomorrow13 = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 13, 0);
    const f = (dt) => dt.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    d.innerHTML = `<div class="title">Schedule send</div>
      <div role="menuitem" class="J-N" data-at="${tomorrow8.getTime()}">Tomorrow morning\n${f(tomorrow8)}</div>
      <div role="menuitem" class="J-N" data-at="${tomorrow13.getTime()}">Tomorrow afternoon\n${f(tomorrow13)}</div>`;
    for (const it of d.querySelectorAll('[role=menuitem]')) it.onclick = () => {
      d.remove();
      send(dlg, Number(it.dataset.at));
    };
    document.body.append(d);
  }

  function wire(dlg) {
    const sendBtn = dlg.querySelector('.T-I-atl[aria-label^="Send"]');
    sendBtn.addEventListener('click', () => send(dlg));
    sendBtn.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        send(dlg);
      }
    });
    dlg.querySelector('[aria-label="More send options"]').addEventListener('click', () => menu([{ label: 'Schedule send', run: () => scheduleDialog(dlg) }]));
    dlg.querySelector('.moreopts').addEventListener('click', () =>
      menu([{ label: 'Plain text mode', checkbox: true, checked: plainTextMode, run: () => {
        plainTextMode = !plainTextMode;
        localStorage.setItem('fg.plain', plainTextMode ? '1' : '0');
      } }]));
    dlg.querySelector('.discard').addEventListener('click', () => {
      dlg.remove();
      toast('Draft discarded.', 2000);
    });
    dlg.querySelector('.close').addEventListener('click', () => {
      const d = load('fg.drafts');
      d.push(snapshot(dlg));
      save('fg.drafts', d);
      dlg.remove();
    });
    dlg.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        send(dlg);
      }
    });
    for (const inp of dlg.querySelectorAll('input.rcpt')) inp.addEventListener('blur', () => chipify(inp.parentElement));
  }

  $('#composeBtn').addEventListener('click', () => openCompose());
  window.addEventListener('hashchange', render);
  render();
  // Pop-out compose window: ?view=cm&draft=<id> opens just the compose, full page.
  const params = new URLSearchParams(location.search);
  if (params.get('view') === 'cm') {
    document.body.classList.add('popout');
    const d = load('fg.drafts').find((x) => x.draftId === params.get('draft'));
    if (d) save('fg.drafts', load('fg.drafts').filter((x) => x.draftId !== d.draftId));
    openCompose(d || {});
  }
  window.__fgOpenCompose = openCompose;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') for (const a of document.querySelectorAll('.alert[role=alertdialog]')) a.remove();
  });
  window.__fgAddReply = (originalId, from) => {
    const all = load('fg.sent');
    const o = all.find((x) => x.id === originalId);
    const tid = hex(8);
    all.push({ id: hex(8), threadId: hex(8), legacyThreadId: tid, from, to: [{ email: ME, type: 'to' }], subject: 'Re: ' + o.subject,
      html: `<div>Thanks, sounds good.</div><br><div class="gmail_quote"><div class="gmail_attr">On Mon, ${esc(from)} wrote:</div><blockquote class="gmail_quote">${o.html}</blockquote></div>`,
      at: Date.now(), pending: false });
    save('fg.sent', all);
    return tid;
  };
})();
