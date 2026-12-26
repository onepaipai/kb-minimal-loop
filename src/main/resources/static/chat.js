'use strict';

/* 会话与问答：会话列表、消息渲染（Markdown 子集 + 引用角标）、流式问答与引用展示。 */

/* ---------------- 会话（服务端保存，跨设备同步） ---------------- */

function newSessionId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return 'web-' + window.crypto.randomUUID();
    }
    return 'web-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/** 从服务端拉会话清单；当前会话不在清单里时自动切到最近更新的那个。 */
async function refreshSessionList() {
    const local = cachedSessions.find((s) => s.id === currentSessionId && s.updatedAt === null);
    try {
        cachedSessions = await api('/api/sessions');
    } catch (e) {
        // 已退出登录时的报错不必再提示
        if (localStorage.getItem(TOKEN_KEY)) {
            showError(e.message);
        }
        return;
    }
    // 还没落库的“新对话”占位保留在清单最前面，否则会被服务端清单冲掉又跳回旧会话
    if (local && !cachedSessions.some((s) => s.id === local.id)) {
        cachedSessions.unshift(local);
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
        showError(e.message);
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

/** 开一段新对话：先放一个占位项，首次提问落库后服务端清单里就会出现它；重复点不留多个空占位。 */
function startNewSession() {
    currentSessionId = newSessionId();
    cachedMessages = [];
    cachedSessions = cachedSessions.filter((session) => session.updatedAt !== null);
    cachedSessions.unshift({ id: currentSessionId, title: '新对话', updatedAt: null });
    renderSessionList();
    renderMessages();
    showView('chat');
    $('question').focus();
}

async function deleteSession(id, event) {
    event.stopPropagation();
    const target = cachedSessions.find((s) => s.id === id);
    const title = (target && target.title) || '新对话';
    const ok = await kbAsk({
        title: '删除会话',
        message: '确定删除「' + title + '」吗？这段对话的聊天记录会一起删除。',
        okText: '删除',
        danger: true,
    });
    if (!ok) {
        return;
    }
    try {
        await api('/api/sessions/' + encodeURIComponent(id), { method: 'DELETE' });
    } catch (e) {
        showError(e.message);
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
        const title = session.title || '新对话';
        const item = document.createElement('div');
        item.className = 'session-item' + (session.id === currentSessionId ? ' active' : '');
        item.title = title;
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.className = 'session-checkbox';
        check.dataset.id = session.id;
        check.setAttribute('aria-label', '选择会话「' + title + '」');
        check.addEventListener('click', (e) => e.stopPropagation());
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'session-title';
        open.textContent = title;
        open.addEventListener('click', () => switchSession(session.id));
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'session-del';
        del.textContent = '×';
        del.title = '删除会话';
        del.setAttribute('aria-label', '删除会话「' + title + '」');
        del.addEventListener('click', (e) => deleteSession(session.id, e));
        item.append(check, open, del);
        list.appendChild(item);
    });
    syncBatchButtons();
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

/** 用户是否贴着消息底部（距底 120px 以内）。 */
function isStickToBottom() {
    const container = $('messages');
    return container.scrollHeight - container.scrollTop - container.clientHeight <= 120;
}

/** 定位到最新一条；force 为 false 时只在用户本来就贴着底部才跟随，往上翻历史时不被打断。 */
function scrollMessagesToBottom(force) {
    if (!force && !isStickToBottom()) {
        return;
    }
    const container = $('messages');
    container.scrollTop = container.scrollHeight;
}

function emptyStateElement() {
    const empty = document.createElement('div');
    empty.className = 'chat-empty';
    const icon = document.createElement('div');
    icon.className = 'chat-empty-icon';
    icon.textContent = '✦';
    const title = document.createElement('div');
    title.className = 'chat-empty-title';
    title.textContent = '有什么想了解的？';
    const desc = document.createElement('div');
    desc.className = 'chat-empty-desc';
    desc.textContent = '在下方输入问题，或点一个常用问题开始。';
    empty.append(icon, title, desc);
    return empty;
}

/** message：role / text 必填；assistant 另可带 hits、question、messageId、starred、feedbackToken；
    live 表示正在生成（正文稍后由流式过程填入），search 表示“只检索”的结果（不给回答类操作）。 */
function messageElement(message) {
    const wrap = document.createElement('div');
    const isAssistant = message.role === 'assistant';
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
    bubble.appendChild(text);

    if (!isAssistant) {
        text.textContent = message.text;
        wrap.appendChild(bubble);
        return wrap;
    }

    // 原始回答留在节点上：复制、反馈都用原文（反馈凭证按原问答内容校验，不能传渲染后的文字）
    wrap.dataset.answer = message.text || '';
    if (message.live) {
        wrap.classList.add('is-streaming');
    }
    const hits = message.hits || [];
    if (!message.live) {
        text.setAttribute('aria-live', 'polite');
        text.classList.add('md');
        renderRichText(text, message.text, hits, wrap, false);
    }
    const hitsEl = document.createElement('div');
    hitsEl.className = 'hits';
    renderHitsInto(hitsEl, hits);
    bubble.appendChild(hitsEl);
    if (message.search) {
        wrap.appendChild(bubble);
        return wrap;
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
    star.classList.add('star-btn');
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
    return wrap;
}

function avatarElement() {
    const avatar = document.createElement('div');
    avatar.className = 'msg-avatar';
    avatar.textContent = '✦';
    return avatar;
}

/** 复制回答原文（含引用编号）到剪贴板；浏览器不支持时降级为提示。 */
async function copyAnswer(wrap) {
    const text = wrap.dataset.answer || '';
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
    if (asking) {
        showWarning('回答还在生成，请等它结束再重问');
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

/** 回答反馈：优先带服务端消息 id；没有 id 时带原问答文本与反馈凭证。提交后禁用评分两个按钮。 */
async function submitFeedback(wrap, button, helpful) {
    const question = wrap.dataset.question || '';
    if (!question) {
        return;
    }
    try {
        await api('/api/feedback', {
            method: 'POST',
            body: {
                question,
                answer: wrap.dataset.answer || '',
                helpful,
                feedbackToken: wrap.dataset.feedbackToken || null,
                messageId: wrap.dataset.messageId || null,
            },
        });
        wrap.querySelectorAll('.msg-actions .fb-btn').forEach((b) => { b.disabled = true; });
        button.classList.add('picked');
        showSuccess('已记录反馈');
    } catch (e) {
        showError(e.message);
    }
}

function renderMessages() {
    const container = $('messages');
    container.textContent = '';
    $('chatView').classList.toggle('has-messages', cachedMessages.length > 0);
    if (cachedMessages.length === 0) {
        container.appendChild(emptyStateElement());
        return;
    }
    cachedMessages.forEach((m) => container.appendChild(messageElement(m)));
    scrollMessagesToBottom(true);
}

/* ---------------- 回答富文本渲染 ----------------
   模型回答里常带 Markdown（加粗、列表、表格、代码块），按纯文本显示会很难读。
   这里只实现常见的 Markdown 子集，全程用 DOM 拼节点、不碰 innerHTML，回答里的任何 HTML 都按文字显示。 */

const INLINE_PATTERN = /`([^`\n]+)`|\*\*(?=\S)(.+?\S)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)|\[(\d+)\]|\*(?=\S)([^*\n]+?\S)\*|~~(?=\S)([^~\n]+?\S)~~/g;

function unescapeText(text) {
    return text.replace(/\\([\\`*_{}\[\]()#+\-.!|>~])/g, '$1');
}

/** 行内渲染：行内代码、加粗、斜体、删除线、链接，以及引用角标 [n]（n 在依据范围内才变成可点角标）。 */
function renderInline(parent, raw, hits, wrap) {
    let last = 0;
    for (const match of raw.matchAll(INLINE_PATTERN)) {
        if (match.index > last) {
            parent.appendChild(document.createTextNode(unescapeText(raw.slice(last, match.index))));
        }
        const token = match[0];
        if (token.startsWith('`')) {
            const code = document.createElement('code');
            code.textContent = match[1];
            parent.appendChild(code);
        } else if (token.startsWith('**')) {
            const strong = document.createElement('strong');
            renderInline(strong, match[2], hits, wrap);
            parent.appendChild(strong);
        } else if (match[3] !== undefined) {
            appendLink(parent, match[3], match[4], token, hits, wrap);
        } else if (token.startsWith('[')) {
            appendCitation(parent, Number(match[5]), hits, wrap);
        } else if (token.startsWith('*')) {
            const em = document.createElement('em');
            renderInline(em, match[6], hits, wrap);
            parent.appendChild(em);
        } else {
            const del = document.createElement('del');
            renderInline(del, match[7], hits, wrap);
            parent.appendChild(del);
        }
        last = match.index + token.length;
    }
    parent.appendChild(document.createTextNode(unescapeText(raw.slice(last))));
}

/** 链接只放行 http/https，其余协议原样显示；文字部分继续走行内渲染。 */
function appendLink(parent, label, href, token, hits, wrap) {
    if (!/^https?:\/\//i.test(href)) {
        parent.appendChild(document.createTextNode(token));
        return;
    }
    const link = document.createElement('a');
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    renderInline(link, label, hits, wrap);
    parent.appendChild(link);
}

function appendCitation(parent, n, hits, wrap) {
    if (!(n >= 1 && n <= hits.length)) {
        parent.appendChild(document.createTextNode('[' + n + ']'));
        return;
    }
    const cite = document.createElement('button');
    cite.type = 'button';
    cite.className = 'cite-ref';
    cite.textContent = String(n);
    cite.title = hits[n - 1].source;
    cite.addEventListener('click', () => openCitation(wrap, n));
    parent.appendChild(cite);
}

/** 列表项识别：返回 { ordered, indent, text }，不是列表项（或越过末尾）返回 null。 */
function matchListItem(line) {
    if (typeof line !== 'string') {
        return null;
    }
    const match = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (!match) {
        return null;
    }
    return { ordered: /\d/.test(match[2]), indent: match[1].length, text: match[3] };
}

function isTableDivider(line) {
    return typeof line === 'string' && line.indexOf('-') >= 0 && /^\s*\|?[\s:|-]+\|?\s*$/.test(line);
}

function appendTableRow(parent, rowText, tag, hits, wrap) {
    const row = document.createElement('tr');
    rowText.replace(/^\|/, '').replace(/\|$/, '').split('|').forEach((cellText) => {
        const cell = document.createElement(tag);
        renderInline(cell, cellText.trim(), hits, wrap);
        row.appendChild(cell);
    });
    parent.appendChild(row);
}

/** 把回答渲染成富文本：段落、标题、有序/无序列表（支持缩进嵌套）、表格、代码块、引用、分割线。
    streaming 为 true 时在末尾补一个打字光标，供流式输出过程中反复调用。 */
function renderRichText(container, raw, hits, wrap, streaming) {
    container.textContent = '';
    const lines = String(raw || '').replace(/\r\n?/g, '\n').split('\n');
    let paragraph = null;
    let quote = null;
    const lists = [];
    let index = 0;
    while (index < lines.length) {
        const line = lines[index];
        const trimmed = line.trim();
        if (/^```/.test(trimmed)) {
            paragraph = null;
            quote = null;
            lists.length = 0;
            const codeLines = [];
            index += 1;
            while (index < lines.length && !/^```/.test(lines[index].trim())) {
                codeLines.push(lines[index]);
                index += 1;
            }
            const pre = document.createElement('pre');
            const code = document.createElement('code');
            code.textContent = codeLines.join('\n');
            pre.appendChild(code);
            container.appendChild(pre);
            index += 1;
            continue;
        }
        if (trimmed === '') {
            paragraph = null;
            quote = null;
            // 列表遇到空行不急着结束：下一个非空行还是同类列表项就接着排（宽松列表）
            let next = index + 1;
            while (next < lines.length && lines[next].trim() === '') {
                next += 1;
            }
            const upcoming = matchListItem(lines[next]);
            if (lists.length > 0 && (!upcoming || upcoming.ordered !== lists[0].ordered)) {
                lists.length = 0;
            }
            index += 1;
            continue;
        }
        // “标题”下一行画 === 或 --- 是标题的另一种写法
        if (paragraph && /^(-{3,}|={3,})$/.test(trimmed)) {
            const heading = document.createElement('h4');
            while (paragraph.firstChild) {
                heading.appendChild(paragraph.firstChild);
            }
            paragraph.replaceWith(heading);
            paragraph = null;
            index += 1;
            continue;
        }
        const heading = trimmed.match(/^(#{1,6})\s+(.*)$/);
        if (heading) {
            paragraph = null;
            quote = null;
            lists.length = 0;
            const title = document.createElement('h4');
            renderInline(title, heading[2], hits, wrap);
            container.appendChild(title);
            index += 1;
            continue;
        }
        if (/^([-*_])(\s*\1){2,}$/.test(trimmed)) {
            paragraph = null;
            quote = null;
            lists.length = 0;
            container.appendChild(document.createElement('hr'));
            index += 1;
            continue;
        }
        if (trimmed.startsWith('|') && isTableDivider(lines[index + 1])) {
            paragraph = null;
            quote = null;
            lists.length = 0;
            const table = document.createElement('table');
            table.className = 'md-table';
            const head = document.createElement('thead');
            appendTableRow(head, trimmed, 'th', hits, wrap);
            const body = document.createElement('tbody');
            index += 2;
            while (index < lines.length && lines[index].trim().startsWith('|')) {
                appendTableRow(body, lines[index].trim(), 'td', hits, wrap);
                index += 1;
            }
            table.append(head, body);
            const scroll = document.createElement('div');
            scroll.className = 'md-table-wrap';
            scroll.appendChild(table);
            container.appendChild(scroll);
            continue;
        }
        const item = matchListItem(line);
        if (item) {
            paragraph = null;
            quote = null;
            // 缩进变浅或编号方式变了就回到上一层
            while (lists.length > 0 && (item.indent < lists[lists.length - 1].indent - 1
                || item.ordered !== lists[lists.length - 1].ordered)) {
                lists.pop();
            }
            const top = lists[lists.length - 1];
            let target = null;
            if (!top || item.indent > top.indent + 1) {
                // 没有打开的列表，或比上一层深 2 格以上：新开一层，子列表挂在上一个列表项里
                const list = document.createElement(item.ordered ? 'ol' : 'ul');
                list.className = 'md-list';
                (top ? top.item : container).appendChild(list);
                lists.push({ list, ordered: item.ordered, indent: item.indent });
                target = list;
            } else {
                target = top.list;
            }
            const li = document.createElement('li');
            renderInline(li, item.text, hits, wrap);
            target.appendChild(li);
            lists[lists.length - 1].item = li;
            index += 1;
            continue;
        }
        if (trimmed.startsWith('>')) {
            paragraph = null;
            lists.length = 0;
            if (!quote) {
                quote = document.createElement('blockquote');
                container.appendChild(quote);
            }
            const part = document.createElement('p');
            renderInline(part, trimmed.replace(/^>\s?/, ''), hits, wrap);
            quote.appendChild(part);
            index += 1;
            continue;
        }
        if (lists.length > 0) {
            // 紧跟列表项的普通行并入该项（与 Markdown 的惰性续行一致）
            const li = lists[lists.length - 1].item;
            li.appendChild(document.createElement('br'));
            renderInline(li, trimmed, hits, wrap);
        } else {
            quote = null;
            if (!paragraph) {
                paragraph = document.createElement('p');
                container.appendChild(paragraph);
            } else {
                paragraph.appendChild(document.createElement('br'));
            }
            renderInline(paragraph, trimmed, hits, wrap);
        }
        index += 1;
    }
    if (streaming) {
        // 打字光标跟在最后一个文字块末尾
        let host = container;
        while (host.lastElementChild && host.lastElementChild.matches('p, li, td, th, h4, blockquote')) {
            host = host.lastElementChild;
        }
        const caret = document.createElement('span');
        caret.className = 'typing-caret';
        host.appendChild(caret);
    }
}

function openCitation(wrap, n) {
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

/** 回答结束后的统一收尾：渲染正文与引用角标、依据列表，放开操作按钮。
    未保存的回答（出错或中途停止）不给评分和收藏——服务端没有这条消息。 */
function finishAnswer(wrap, result, saved) {
    const textEl = wrap.querySelector('.msg-text');
    textEl.classList.remove('typing');
    textEl.classList.add('md');
    textEl.setAttribute('aria-live', 'polite');
    renderRichText(textEl, result.answer, result.hits || [], wrap, false);
    renderHitsInto(wrap.querySelector('.hits'), result.hits || []);
    wrap.classList.remove('is-streaming');
    wrap.dataset.answer = result.answer || '';
    if (!saved) {
        wrap.classList.add('answer-unsaved');
    }
}

/** 回答落库后把服务端的消息 id 补到刚生成的气泡上：收藏与按消息反馈都依赖它。 */
async function syncLastMessageId(wrap) {
    const sessionId = currentSessionId;
    try {
        const messages = await api('/api/sessions/' + encodeURIComponent(sessionId) + '/messages');
        const last = [...(messages || [])].reverse().find((item) => item.role === 'assistant');
        if (!last || currentSessionId !== sessionId) {
            return;
        }
        wrap.dataset.messageId = last.id;
        const cached = cachedMessages.find((m) => m.role === 'assistant' && !m.messageId && m.text === wrap.dataset.answer);
        if (cached) {
            cached.messageId = last.id;
        }
    } catch (e) {
        // 拿不到 id 不影响回答本身
    }
}

async function askOnce(request, wrap) {
    const textEl = wrap.querySelector('.msg-text');
    textEl.classList.add('typing');
    textEl.textContent = '检索并生成中…';
    return api('/api/ask', { method: 'POST', body: request });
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

/** 手写 SSE 解析：fetch 不能用 EventSource（POST + Authorization 头只能走 fetch）。 */
async function askStream(request, wrap, signal) {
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
    const textEl = wrap.querySelector('.msg-text');
    textEl.classList.add('typing');
    textEl.textContent = '检索中…';
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let answer = '';
    let hits = [];
    let feedbackToken = null;
    let firstToken = false;
    let scrollQueued = false;
    let renderQueued = false;
    // 逐字渲染与跟随滚动都按帧合并，token 再密也只重排一次
    const queueScroll = () => {
        if (scrollQueued) {
            return;
        }
        scrollQueued = true;
        requestAnimationFrame(() => {
            scrollMessagesToBottom(false);
            scrollQueued = false;
        });
    };
    const queueRender = () => {
        if (renderQueued) {
            return;
        }
        renderQueued = true;
        requestAnimationFrame(() => {
            renderQueued = false;
            // 回答已结束（出错、停止或收尾完成）就不再重绘，免得把收尾后的内容覆盖回带光标的版本
            if (!wrap.classList.contains('is-streaming')) {
                return;
            }
            textEl.classList.add('md');
            renderRichText(textEl, answer, hits, wrap, true);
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
                    renderHitsInto(wrap.querySelector('.hits'), hits);
                    if (!firstToken) {
                        textEl.textContent = '生成中…';
                    }
                } else if (event === 'token') {
                    firstToken = true;
                    answer += data;
                    queueRender();
                    queueScroll();
                } else if (event === 'final') {
                    firstToken = true;
                    answer = data;
                    queueRender();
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
            if (!firstToken) {
                textEl.classList.remove('typing');
                textEl.classList.add('state-stopped');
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
