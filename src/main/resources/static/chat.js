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
    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    meta.textContent = message.role === 'user' ? '我' : '回答';
    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    const text = document.createElement('div');
    text.className = 'msg-text';
    if (message.role === 'assistant') {
        text.setAttribute('aria-live', 'polite');
    }
    text.textContent = message.text;
    bubble.appendChild(text);
    if (message.role === 'assistant' && message.hits && message.hits.length > 0) {
        const hits = document.createElement('div');
        hits.className = 'hits';
        renderHitsInto(hits, message.hits);
        bubble.appendChild(hits);
    }
    if (message.role === 'assistant') {
        const feedback = document.createElement('div');
        feedback.className = 'feedback-row';
        const up = document.createElement('button');
        up.type = 'button';
        up.className = 'btn btn-ghost-secondary btn-sm fb-btn';
        up.textContent = '有用';
        up.addEventListener('click', () => submitFeedback(wrap, up, true));
        const down = document.createElement('button');
        down.type = 'button';
        down.className = 'btn btn-ghost-secondary btn-sm fb-btn';
        down.textContent = '没用';
        down.addEventListener('click', () => submitFeedback(wrap, down, false));
        feedback.append(up, down);
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.className = 'btn btn-ghost-secondary btn-sm';
        copy.textContent = '复制';
        copy.addEventListener('click', () => copyAnswer(wrap));
        feedback.appendChild(copy);
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'btn btn-ghost-secondary btn-sm';
        retry.textContent = '再次提问';
        retry.addEventListener('click', () => regenerateAnswer(wrap));
        feedback.appendChild(retry);
        const star = document.createElement('button');
        star.type = 'button';
        star.className = 'btn btn-ghost-secondary btn-sm';
        star.textContent = message.starred ? '★ 已收藏' : '☆ 收藏';
        star.dataset.starred = String(Boolean(message.starred));
        star.addEventListener('click', () => toggleStar(wrap, star));
        feedback.appendChild(star);
        if (currentUser && (currentUser.role === 'ADMIN' || currentUser.role === 'DEPT_ADMIN')) {
            const toFaq = document.createElement('button');
            toFaq.type = 'button';
            toFaq.className = 'btn btn-ghost-secondary btn-sm';
            toFaq.textContent = '转标准答案';
            toFaq.addEventListener('click', () => prefillFaq(wrap.dataset.question || ''));
            feedback.appendChild(toFaq);
        }
        bubble.appendChild(feedback);
    }
    wrap.append(meta, bubble);
    return wrap;
}

/** 复制回答到剪贴板；浏览器不支持时降级为提示。 */
async function copyAnswer(wrap) {
    const text = wrap.querySelector('.msg-text').textContent;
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
        button.textContent = next ? '★ 已收藏' : '☆ 收藏';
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
    const answer = wrap.querySelector('.msg-text').textContent;
    try {
        await api('/api/feedback', { method: 'POST', body: { question, answer, helpful } });
        wrap.querySelectorAll('.feedback-row .fb-btn').forEach((b) => { b.disabled = true; });
        button.textContent = '已记录';
        button.classList.add('btn-primary');
        button.classList.remove('btn-outline-secondary');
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

/** 引用命中渲染：默认折叠，编号徽章 + 来源 chip + 高亮命中词 + 跳转原文按钮。 */
function renderHitsInto(container, hits) {
    container.textContent = '';
    container.classList.add('hits');
    const references = hits || [];
    container.hidden = references.length === 0;
    if (references.length === 0) {
        return;
    }
    const heading = document.createElement('div');
    heading.className = 'hits-heading';
    heading.textContent = '参考资料（' + references.length + '）';
    const hint = document.createElement('span');
    hint.className = 'hits-hint';
    hint.textContent = '可查看原文核对';
    heading.appendChild(hint);
    container.appendChild(heading);
    references.forEach((hit) => {
        const block = document.createElement('details');
        block.className = 'hit';
        const summary = document.createElement('summary');
        summary.className = 'hit-meta';
        const badge = document.createElement('span');
        badge.className = 'hit-badge';
        badge.textContent = '[' + hit.index + ']';
        const source = document.createElement('span');
        source.className = 'hit-source';
        source.textContent = hit.source;
        summary.append(badge, source);
        const jump = document.createElement('button');
        jump.type = 'button';
        jump.className = 'btn btn-ghost-secondary btn-sm hit-jump';
        jump.textContent = '查看原文';
        jump.addEventListener('click', (e) => {
            e.preventDefault();
            previewDocument(hit.source);
        });
        summary.appendChild(jump);
        block.appendChild(summary);
        const text = document.createElement('div');
        text.className = 'hit-text';
        highlightTerms(text, hit.text, hit.matchedTerms);
        block.appendChild(text);
        container.appendChild(block);
    });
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
            return { answer, hits, stopped: true };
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
    return { answer, hits, stopped: false };
}
