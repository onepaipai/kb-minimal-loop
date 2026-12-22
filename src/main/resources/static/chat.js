'use strict';

/* 会话与问答：会话列表、消息渲染、流式问答与引用展示。 */

/* ---------------- 会话（服务端保存，跨设备同步） ---------------- */

function newSessionId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return 'web-' + window.crypto.randomUUID();
    }
    return 'web-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/** 从服务端拉会话清单；当前会话不在清单里时自动切到最近更新的那个。 */
async function refreshSessionList() {
    try {
        cachedSessions = await api('/api/sessions');
    } catch (e) {
        showMessage(e.message);
        return;
    }
    const currentExists = cachedSessions.some((s) => s.id === currentSessionId);
    if (cachedSessions.length > 0 && !currentExists && cachedMessages.length === 0 && !asking) {
        await openSession(cachedSessions[0].id);
        return;
    }
    renderSessionList();
}

/** 打开某个会话：从服务端拉消息并渲染。 */
async function openSession(sessionId) {
    const requestToken = ++sessionRequestToken;
    currentSessionId = sessionId;
    try {
        const messages = await api('/api/sessions/' + encodeURIComponent(sessionId) + '/messages');
        if (requestToken !== sessionRequestToken || currentSessionId !== sessionId) {
            return;
        }
        cachedMessages = mapServerMessages(messages);
    } catch (e) {
        if (requestToken !== sessionRequestToken || currentSessionId !== sessionId) {
            return;
        }
        cachedMessages = [];
        showMessage(e.message);
    }
    if (requestToken !== sessionRequestToken || currentSessionId !== sessionId) {
        return;
    }
    renderSessionList();
    renderMessages();
}

/** 服务端消息转 UI 结构：assistant 消息带上追问定位用的 question（取它前面最近的用户消息）。 */
function mapServerMessages(items) {
    const messages = [];
    let lastQuestion = '';
    (items || []).forEach((item) => {
        if (item.role === 'user') {
            lastQuestion = item.content;
            messages.push({ role: 'user', text: item.content });
        } else {
            messages.push({ role: 'assistant', text: item.content, hits: item.refs || [],
                question: lastQuestion, messageId: item.id, starred: item.starred });
        }
    });
    return messages;
}

/** 进应用时调用：先渲染空态，服务端清单到了再刷新并选中最近的会话。 */
function ensureSession() {
    renderSessionList();
    renderMessages();
    refreshSessionList();
}

async function switchSession(id) {
    await openSession(id);
    showView('chat');
}

async function deleteSession(id, event) {
    event.stopPropagation();
    try {
        await api('/api/sessions/' + encodeURIComponent(id), { method: 'DELETE' });
    } catch (e) {
        showMessage(e.message);
        return;
    }
    cachedSessions = cachedSessions.filter((s) => s.id !== id);
    if (currentSessionId === id) {
        cachedMessages = [];
        if (cachedSessions.length > 0) {
            await openSession(cachedSessions[0].id);
        } else {
            currentSessionId = newSessionId();
            renderSessionList();
            renderMessages();
        }
        return;
    }
    renderSessionList();
}

function renderSessionList() {
    const list = $('sessionList');
    list.textContent = '';
    cachedSessions.forEach((session) => {
        const item = document.createElement('div');
        item.className = 'session-item' + (session.id === currentSessionId ? ' active' : '');
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.className = 'session-checkbox me-1';
        check.dataset.id = session.id;
        check.addEventListener('click', (e) => e.stopPropagation());
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'session-title';
        open.textContent = session.title || '新对话';
        open.addEventListener('click', () => switchSession(session.id));
        const del = document.createElement('span');
        del.className = 'session-del';
        del.textContent = '×';
        del.addEventListener('click', (e) => deleteSession(session.id, e));
        item.append(check, open, del);
        list.appendChild(item);
    });
}

/* ---------------- 消息气泡 ---------------- */

const ICONS = {
    up: '<path d="M7 10v11H3a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h4zm0 0l4-8a2 2 0 0 1 3 1.8V9h4.5a2 2 0 0 1 2 2.4l-1.4 7A2 2 0 0 1 19 20H7"/>',
    down: '<path d="M17 14V3h4a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-4zm0 0l-4 8a2 2 0 0 1-3-1.8V15H5.5a2 2 0 0 1-2-2.4l1.4-7A2 2 0 0 1 6 4h11z"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
    retry: '<path d="M20 11a8 8 0 1 0-2.3 6"/><path d="M20 5v6h-6"/>',
    star: '<path d="M12 2l3 6.5 7 .9-5 4.8 1.2 7-6.2-3.3L5.8 21 7 14.2 2 9.4l7-.9z"/>',
    faq: '<path d="M4 4h16v16H4z"/><path d="M8 9h8M8 13h8M8 17h5"/>',
    clip: '<path d="M21 11.5l-8.5 8.5a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8"/>'
};

function actionIcon(name, title) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'kb-icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = ICONS[name];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'msg-action';
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.appendChild(svg);
    return btn;
}

function scrollMessagesToBottom() {
    const container = $('messages');
    container.scrollTop = container.scrollHeight;
}

function messageElement(message) {
    const wrap = document.createElement('div');
    wrap.className = 'msg msg-' + message.role;
    if (message.question) {
        wrap.dataset.question = message.question;
    }
    if (message.messageId) {
        wrap.dataset.messageId = message.messageId;
    }
    if (message.feedbackToken) {
        wrap.dataset.feedbackToken = message.feedbackToken;
    }

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    const text = document.createElement('div');
    text.className = 'msg-text';
    if (message.role === 'assistant') {
        text.setAttribute('aria-live', 'polite');
        text.textContent = message.text;
        const hits = message.hits || [];
        renderInlineCitations(text, hits);
    } else {
        text.textContent = message.text;
    }
    bubble.appendChild(text);

    if (message.role === 'assistant') {
        const hits = message.hits || [];
        if (hits.length > 0) {
            const refs = document.createElement('div');
            refs.className = 'hits';
            renderHitsInto(refs, hits);
            bubble.appendChild(refs);
        }
        const actions = document.createElement('div');
        actions.className = 'msg-actions';
        const up = actionIcon('up', '有用');
        up.classList.add('fb-btn');
        up.addEventListener('click', () => submitFeedback(wrap, up, true));
        const down = actionIcon('down', '没用');
        down.classList.add('fb-btn');
        down.addEventListener('click', () => submitFeedback(wrap, down, false));
        const copy = actionIcon('copy', '复制');
        copy.addEventListener('click', () => copyAnswer(wrap));
        const retry = actionIcon('retry', '再次提问');
        retry.addEventListener('click', () => regenerateAnswer(wrap));
        const star = actionIcon('star', message.starred ? '取消收藏' : '收藏');
        star.classList.toggle('on', Boolean(message.starred));
        star.dataset.starred = String(Boolean(message.starred));
        star.addEventListener('click', () => toggleStar(wrap, star));
        actions.append(up, down, copy, retry, star);
        if (currentUser && (currentUser.role === 'ADMIN' || currentUser.role === 'DEPT_ADMIN')) {
            const toFaq = actionIcon('faq', '转标准答案');
            toFaq.addEventListener('click', () => prefillFaq(wrap.dataset.question || ''));
            actions.appendChild(toFaq);
        }
        bubble.appendChild(actions);
        wrap.append(avatarElement(), bubble);
    } else {
        wrap.appendChild(bubble);
    }
    return wrap;
}

function avatarElement() {
    const avatar = document.createElement('div');
    avatar.className = 'msg-avatar';
    avatar.textContent = '✦';
    return avatar;
}

/** 把答案里的 [n] 渲染成可点击角标，点击展开对应资料。流式过程中保持纯文本，只在完整答案调用。 */
function renderInlineCitations(textEl, hits) {
    const answer = textEl.textContent;
    const pattern = /\[(\d+)\]/g;
    if (!pattern.test(answer) || !hits || hits.length === 0) {
        pattern.lastIndex = 0;
        return;
    }
    pattern.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0;
    let match;
    while ((match = pattern.exec(answer)) !== null) {
        if (match.index > last) {
            frag.appendChild(document.createTextNode(answer.slice(last, match.index)));
        }
        const n = Number(match[1]);
        if (n >= 1 && n <= hits.length) {
            const cite = document.createElement('button');
            cite.type = 'button';
            cite.className = 'cite-ref';
            cite.textContent = String(n);
            cite.dataset.index = String(n);
            cite.title = hits[n - 1].source;
            cite.addEventListener('click', () => openCitation(wrapOf(textEl), n));
            frag.appendChild(cite);
        } else {
            frag.appendChild(document.createTextNode(match[0]));
        }
        last = match.index + match[0].length;
    }
    if (last < answer.length) {
        frag.appendChild(document.createTextNode(answer.slice(last)));
    }
    textEl.textContent = '';
    textEl.appendChild(frag);
}

function wrapOf(textEl) {
    return textEl.closest('.msg');
}

function openCitation(wrap, n) {
    if (!wrap) {
        return;
    }
    const details = wrap.querySelector('.hits-toggle');
    if (!details) {
        return;
    }
    details.open = true;
    const hit = wrap.querySelector('.hit[data-index="' + n + '"]');
    if (hit) {
        hit.open = true;
        hit.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
}

/** 读取答案纯文本（排除角标按钮数字），用于复制与反馈。 */
function plainAnswerText(wrap) {
    const textEl = wrap.querySelector('.msg-text');
    if (!textEl) {
        return '';
    }
    const clone = textEl.cloneNode(true);
    clone.querySelectorAll('.cite-ref').forEach((el) => el.remove());
    return clone.textContent;
}

/** 复制回答到剪贴板；浏览器不支持时降级为提示。 */
async function copyAnswer(wrap) {
    const text = plainAnswerText(wrap);
    if (!text) {
        return;
    }
    try {
        await navigator.clipboard.writeText(text);
        showSuccess('已复制回答');
    } catch (e) {
        showError('复制失败：' + e.message);
    }
}

/** 重新生成：把原问题回填并直接重发一次（走当前流式/整段设置）。 */
function regenerateAnswer(wrap) {
    const question = wrap.dataset.question;
    if (!question) {
        return;
    }
    $('question').value = question;
    $('askForm').requestSubmit();
}

/** 收藏/取消收藏当前回答：气泡记住服务端消息 id 后切换。 */
async function toggleStar(wrap, button) {
    const id = wrap.dataset.messageId;
    if (!id) {
        showError('这条回答还没有保存，稍后再试');
        return;
    }
    const next = button.dataset.starred !== 'true';
    try {
        await api('/api/messages/' + id + '/star?starred=' + next, { method: 'PUT' });
        button.dataset.starred = String(next);
        button.classList.toggle('on', next);
        button.title = next ? '取消收藏' : '收藏';
        showSuccess(next ? '已收藏' : '已取消收藏');
    } catch (e) {
        showError(e.message);
    }
}

/** 回答反馈：按原问答提交好评/差评，提交后禁用评分两个按钮（转标准答案保留可用）。 */
async function submitFeedback(wrap, button, helpful) {
    const question = wrap.dataset.question || '';
    if (!question) {
        return;
    }
    const answer = plainAnswerText(wrap);
    try {
        await api('/api/feedback', {
            method: 'POST',
            body: {
                question,
                answer,
                helpful,
                feedbackToken: wrap.dataset.feedbackToken || null,
                messageId: wrap.dataset.messageId || null,
            },
        });
        wrap.querySelectorAll('.msg-actions .fb-btn').forEach((b) => { b.disabled = true; });
        button.classList.add('picked');
        showSuccess('已记录反馈');
    } catch (e) {
        showMessage(e.message);
    }
}

function renderMessages() {
    const container = $('messages');
    container.textContent = '';
    if (cachedMessages.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'chat-empty';
        empty.textContent = '在下面输入问题开始对话，回答会带资料来源引用。';
        container.appendChild(empty);
        return;
    }
    cachedMessages.forEach((m) => container.appendChild(messageElement(m)));
    scrollMessagesToBottom();
}

/** 引用命中渲染：默认折叠成"N 条依据"，展开后每条资料可再展开正文。 */
function renderHitsInto(container, hits) {
    container.textContent = '';
    const references = hits || [];
    container.hidden = references.length === 0;
    if (references.length === 0) {
        return;
    }
    const toggle = document.createElement('details');
    toggle.className = 'hits-toggle';
    const summary = document.createElement('summary');
    summary.className = 'hits-toggle-summary';
    const clip = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    clip.setAttribute('class', 'kb-icon');
    clip.setAttribute('viewBox', '0 0 24 24');
    clip.setAttribute('width', '14');
    clip.setAttribute('height', '14');
    clip.setAttribute('fill', 'none');
    clip.setAttribute('stroke', 'currentColor');
    clip.setAttribute('stroke-width', '1.7');
    clip.setAttribute('stroke-linecap', 'round');
    clip.setAttribute('stroke-linejoin', 'round');
    clip.innerHTML = ICONS.clip;
    const label = document.createElement('span');
    label.textContent = references.length + ' 条依据';
    summary.append(clip, label);
    toggle.appendChild(summary);

    const list = document.createElement('div');
    list.className = 'hits-list';
    references.forEach((hit) => {
        const block = document.createElement('details');
        block.className = 'hit';
        block.dataset.index = String(hit.index);
        const head = document.createElement('summary');
        head.className = 'hit-meta';
        const badge = document.createElement('span');
        badge.className = 'hit-badge';
        badge.textContent = String(hit.index);
        const source = document.createElement('span');
        source.className = 'hit-source';
        source.textContent = hit.source;
        head.append(badge, source);
        const jump = document.createElement('button');
        jump.type = 'button';
        jump.className = 'hit-jump';
        jump.textContent = '原文';
        jump.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            previewDocument(hit.source);
        });
        head.appendChild(jump);
        block.appendChild(head);
        const text = document.createElement('div');
        text.className = 'hit-text';
        highlightTerms(text, hit.text, hit.matchedTerms);
        block.appendChild(text);
        list.appendChild(block);
    });
    toggle.appendChild(list);
    container.appendChild(toggle);
}

/** 纯 DOM 高亮：把命中词包进 <mark>，不用 innerHTML，避免注入。 */
function highlightTerms(container, text, terms) {
    const value = text || '';
    if (!terms || terms.length === 0) {
        container.textContent = value;
        return;
    }
    const escaped = terms.filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (escaped.length === 0) {
        container.textContent = value;
        return;
    }
    const regex = new RegExp('(' + escaped.join('|') + ')', 'gi');
    let last = 0;
    for (const match of value.matchAll(regex)) {
        container.appendChild(document.createTextNode(value.slice(last, match.index)));
        const mark = document.createElement('mark');
        mark.textContent = match[0];
        container.appendChild(mark);
        last = match.index + match[0].length;
    }
    container.appendChild(document.createTextNode(value.slice(last)));
}

/* ---------------- 问答 ---------------- */

function buildAskRequest(question) {
    const request = {
        question,
        sessionId: currentSessionId,
    };
    const department = $('askDepartment').value.trim();
    if (department) {
        request.department = department;
    }
    const sources = $('askSources').value.split(',').map((s) => s.trim()).filter(Boolean);
    if (sources.length > 0) {
        request.sources = sources;
    }
    return request;
}


async function askOnce(request, bubble) {
    const textEl = bubble.querySelector('.msg-text');
    textEl.classList.add('typing');
    textEl.textContent = '检索并生成中…';
    try {
        const response = await api('/api/ask', { method: 'POST', body: request });
        textEl.classList.remove('typing');
        textEl.textContent = response.answer;
        renderHitsInto(bubble.querySelector('.hits') || appendHitsContainer(bubble), response.hits);
        bubble.closest('.msg').dataset.feedbackToken = response.feedbackToken || '';
        scrollMessagesToBottom();
        return response;
    } catch (e) {
        textEl.classList.remove('typing');
        throw e;
    }
}

function fetchAskStream(request, signal) {
    const token = localStorage.getItem(TOKEN_KEY);
    return fetch('/api/ask-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify(request),
        signal,
    });
}

function appendHitsContainer(bubble) {
    const hits = document.createElement('div');
    hits.className = 'hits';
    hits.hidden = true;
    hits.setAttribute('aria-live', 'polite');
    bubble.appendChild(hits);
    return hits;
}

/** 手写 SSE 解析：fetch 不能用 EventSource（POST + Authorization 头只能走 fetch）。 */
async function askStream(request, bubble, signal) {
    let response = await fetchAskStream(request, signal);
    if (response.status === 401 && await tryRefresh()) {
        response = await fetchAskStream(request, signal);
    }
    if (response.status === 401) {
        logout('登录已过期，请重新登录');
        throw new Error('未登录');
    }
    if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.message || '请求失败（' + response.status + '）');
    }
    const textEl = bubble.querySelector('.msg-text');
    textEl.classList.add('typing');
    textEl.textContent = '检索中…';
    const hitsEl = appendHitsContainer(bubble);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let answer = '';
    let hits = [];
    let feedbackToken = null;
    let firstToken = false;
    let scrollQueued = false;
    const queueScroll = () => {
        if (scrollQueued) {
            return;
        }
        scrollQueued = true;
        requestAnimationFrame(() => {
            scrollMessagesToBottom();
            scrollQueued = false;
        });
    };
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            buffer += decoder.decode(value, { stream: true });
            const events = buffer.split('\n\n');
            buffer = events.pop();
            for (const raw of events) {
                let event = '';
                const dataLines = [];
                for (const line of raw.split('\n')) {
                    if (line.startsWith('event:')) {
                        event = line.slice(6).trim();
                    } else if (line.startsWith('data:')) {
                        dataLines.push(line.slice(5).replace(/^ /, ''));
                    }
                }
                const data = dataLines.join('\n');
                if (event === 'sources') {
                    hits = JSON.parse(data);
                    renderHitsInto(hitsEl, hits);
                    textEl.textContent = '生成中…';
                    queueScroll();
                } else if (event === 'token') {
                    if (!firstToken) {
                        firstToken = true;
                        textEl.classList.remove('typing');
                        textEl.textContent = '';
                    }
                    answer += data;
                    textEl.appendChild(document.createTextNode(data));
                    queueScroll();
                } else if (event === 'final') {
                    firstToken = true;
                    answer = data;
                    textEl.classList.remove('typing');
                    textEl.textContent = data;
                    queueScroll();
                } else if (event === 'feedback') {
                    feedbackToken = data;
                } else if (event === 'error') {
                    throw new Error(data || '流式回答失败');
                }
            }
        }
    } catch (e) {
        if (e.name === 'AbortError') {
            reader.cancel().catch(() => {});
            textEl.classList.remove('typing');
            textEl.classList.add('state-stopped');
            if (!firstToken) {
                textEl.textContent = '已停止生成';
            }
            return { answer, hits, feedbackToken, stopped: true };
        }
        throw e;
    } finally {
        try {
            reader.releaseLock();
        } catch (e) {
            // 流已关闭时忽略
        }
    }
    if (!firstToken) {
        textEl.classList.remove('typing');
        textEl.textContent = answer;
    }
    return { answer, hits, feedbackToken, stopped: false };
}
