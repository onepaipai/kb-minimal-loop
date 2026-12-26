'use strict';

/* 页面事件绑定与启动初始化：表单提交、按钮动作与会话恢复。 */

$('faqForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        let result;
        if (editingFaqId) {
            result = await api('/api/faq/' + editingFaqId, {
                method: 'PUT',
                body: {
                    answer: $('faqAnswer').value,
                    keywords: $('faqKeywords').value.trim() || null,
                    department: $('faqDepartment').value.trim() || 'all',
                    enabled: $('faqEnabled').checked,
                },
            });
        } else {
            result = await api('/api/faq', {
                method: 'POST',
                body: {
                    question: $('faqQuestion').value.trim(),
                    answer: $('faqAnswer').value,
                    keywords: $('faqKeywords').value.trim() || null,
                    department: $('faqDepartment').value.trim() || 'all',
                },
            });
        }
        showSuccess('标准答案「' + result.question + '」已保存');
        resetFaqForm();
        loadFaqs();
    } catch (err) {
        showError(err.message);
    }
});

$('faqCancelEditBtn').addEventListener('click', resetFaqForm);
$('refreshFaqBtn').addEventListener('click', () => loadFaqs());

/* ---------------- 知识盲区看板 ---------------- */

async function loadMissStats() {
    try {
        let query = '?limit=50';
        const keyword = $('missKeyword').value.trim();
        if (keyword) {
            query += '&q=' + encodeURIComponent(keyword);
        }
        const stats = await api('/api/admin/miss-stats' + query);
        const tbody = $('missTable').querySelector('tbody');
        tbody.textContent = '';
        if ((stats || []).length === 0) {
            appendEmptyRow(tbody, 4, '还没有没答上的问题。');
        }
        (stats || []).forEach((stat) => {
            const row = document.createElement('tr');
            const question = document.createElement('td');
            question.textContent = stat.question;
            const count = document.createElement('td');
            count.textContent = stat.count;
            const last = document.createElement('td');
            last.textContent = formatTime(stat.lastAskedAt);
            const action = document.createElement('td');
            const toFaq = document.createElement('button');
            toFaq.type = 'button';
            toFaq.className = 'btn btn-outline-primary btn-sm';
            toFaq.textContent = '转标准答案';
            toFaq.addEventListener('click', () => prefillFaq(stat.question));
            const toEntry = document.createElement('button');
            toEntry.type = 'button';
            toEntry.className = 'btn btn-outline-secondary btn-sm ms-1';
            toEntry.textContent = '补知识条目';
            toEntry.addEventListener('click', () => prefillEntry(stat.question));
            action.append(toFaq, toEntry);
            row.append(question, count, last, action);
            tbody.appendChild(row);
        });
    } catch (e) {
        showError(e.message);
    }
}

/** 从盲区问题预填知识条目表单：标题带过去，正文留占位待补。 */
function prefillEntry(question) {
    resetEntryForm();
    $('entryTitle').value = question;
    $('entryContent').value = '待补充：' + question + '\n';
    showView('entries');
    $('entryContent').focus({ preventScroll: true });
    $('entryForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

$('refreshMissBtn').addEventListener('click', () => loadMissStats());
$('missKeyword').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        loadMissStats();
    }
});

/* ---------------- 表格勾选联动 ---------------- */

document.addEventListener('change', (event) => {
    const target = event.target;
    if (!target.matches('input[type="checkbox"]')) {
        return;
    }
    if (target.classList.contains('select-all')) {
        // 表头全选：只带动可勾选的行，禁用的行（无权限）不动
        document.querySelectorAll('.' + target.dataset.rows).forEach((box) => {
            if (!box.disabled) {
                box.checked = target.checked;
            }
        });
    } else {
        const table = target.closest('table');
        if (table) {
            syncSelectAll(table.id);
        }
    }
    syncBatchButtons();
});

/* ---------------- 事件绑定 ---------------- */

$('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = e.target.querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = '登录中…';
    showMessage('');
    try {
        const login = await api('/api/auth/login', {
            method: 'POST',
            body: { username: $('loginUsername').value.trim(), password: $('loginPassword').value,
                totpCode: $('loginTotp').value.trim() || null },
        });
        saveSession(login);
        showApp();
    } catch (err) {
        showError(err.message);
    } finally {
        button.disabled = false;
        button.textContent = '登录';
    }
});

$('loginPasswordToggle').addEventListener('click', () => {
    const input = $('loginPassword');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    $('loginPasswordToggle').textContent = show ? '隐藏' : '显示';
    $('loginPasswordToggle').setAttribute('aria-pressed', String(show));
    $('loginPasswordToggle').setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
    input.focus();
});

$('messageClose').addEventListener('click', () => {
    clearTimeout(messageTimer);
    $('message').hidden = true;
});

$('logoutBtn').addEventListener('click', () => logout('', true));

$('menuBtn').addEventListener('click', () => {
    const shell = $('appView');
    shell.classList.toggle('sidebar-open');
    $('menuBtn').setAttribute('aria-expanded', String(shell.classList.contains('sidebar-open')));
});

$('quickAskBtn').addEventListener('click', () => showView('chat'));
$('quickUploadBtn').addEventListener('click', () => showView('manage'));
// “文档清单”与“上传文档”在同一个视图，这里顺手滚到清单，免得两个按钮点了没区别
$('quickDocsBtn').addEventListener('click', () => {
    showView('manage');
    $('docsCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

$('suggestChips').addEventListener('click', (e) => {
    const chip = e.target.closest('button');
    if (!chip) {
        return;
    }
    $('question').value = chip.textContent;
    resizeQuestionInput();
    $('question').focus();
});

$('newSessionBtn').addEventListener('click', startNewSession);
$('chatNewBtn').addEventListener('click', startNewSession);

document.querySelectorAll('.sidebar-link, .tab-link').forEach((link) => {
    link.addEventListener('click', () => showView(link.dataset.view));
});

/** 输入框随内容自动长高，最高约 6 行，再往上内部滚动。 */
function resizeQuestionInput() {
    const input = $('question');
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 160) + 'px';
}

$('question').addEventListener('input', resizeQuestionInput);
// 手机上弹出键盘后底部空间紧张：输入期间收起底部 Tab，把位置让给输入框
$('question').addEventListener('focus', () => { $('appView').classList.add('keyboard-open'); });
$('question').addEventListener('blur', () => { $('appView').classList.remove('keyboard-open'); });

$('question').addEventListener('keydown', (e) => {
    if (e.isComposing) {
        return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        $('askForm').requestSubmit();
    }
});

$('searchOnlyBtn').addEventListener('click', () => searchOnly());
$('askForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (asking) {
        return;
    }
    const question = $('question').value.trim();
    if (!question) {
        return;
    }
    const controller = new AbortController();
    activeAskController = controller;
    asking = true;
    // 生成期间“发送”让位给“停止”，两者占同一个位置，输入区不跳动
    const sendBtn = $('askForm').querySelector('button[type="submit"]');
    sendBtn.hidden = true;
    $('stopAskBtn').hidden = false;
    showMessage('');
    $('question').value = '';
    resizeQuestionInput();
    const container = $('messages');
    const empty = container.querySelector('.chat-empty');
    if (empty) {
        empty.remove();
    }
    $('chatView').classList.add('has-messages');
    const askedSessionId = currentSessionId;
    cachedMessages.push({ role: 'user', text: question });
    container.appendChild(messageElement({ role: 'user', text: question }));
    const assistantEl = messageElement({ role: 'assistant', text: '', question, live: true });
    container.appendChild(assistantEl);
    scrollMessagesToBottom(true);
    try {
        const request = buildAskRequest(question);
        let result;
        if ($('askStream').checked) {
            result = await askStream(request, assistantEl, controller.signal);
        } else {
            result = await askOnce(request, assistantEl);
        }
        const stick = isStickToBottom();
        if (result.answer) {
            finishAnswer(assistantEl, result, !result.stopped);
        } else {
            assistantEl.classList.remove('is-streaming');
            assistantEl.classList.add('answer-unsaved');
        }
        if (stick) {
            scrollMessagesToBottom(true);
        }
        assistantEl.dataset.feedbackToken = result.feedbackToken || '';
        // 流式期间用户可能已切到别的会话：答案只进发起提问的那个会话的缓存
        if (askedSessionId === currentSessionId && !result.stopped) {
            cachedMessages.push({ role: 'assistant', text: result.answer,
                hits: result.hits || [], question, feedbackToken: result.feedbackToken || null });
        }
        // 服务端已落库会话与消息：刷新左侧清单让新会话/新标题出现，并把消息 id 补到气泡上
        refreshSessionList();
        if (!result.stopped && askedSessionId === currentSessionId) {
            await syncLastMessageId(assistantEl);
        }
    } catch (err) {
        const textEl = assistantEl.querySelector('.msg-text');
        textEl.classList.remove('typing');
        textEl.classList.add('state-error');
        textEl.textContent = '出错了：' + err.message;
        assistantEl.classList.remove('is-streaming');
        assistantEl.classList.add('answer-unsaved');
        showError(err.message);
    } finally {
        asking = false;
        activeAskController = null;
        sendBtn.hidden = false;
        $('stopAskBtn').hidden = true;
        scrollMessagesToBottom(false);
    }
});

/** 停止生成：中断当前 SSE 请求，已收到的 token 保留在气泡里。 */
$('stopAskBtn').addEventListener('click', () => {
    if (activeAskController) {
        activeAskController.abort();
        activeAskController = null;
    }
});

let uploading = false;

$('uploadForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (uploading) {
        return;
    }
    const files = Array.from($('uploadFile').files);
    if (files.length === 0) {
        return;
    }
    uploading = true;
    const submitBtn = $('uploadSubmitBtn');
    submitBtn.disabled = true;
    submitBtn.textContent = '上传中…';
    const listEl = $('uploadList');
    listEl.hidden = false;
    listEl.textContent = '';
    $('uploadResult').hidden = true;
    const visibility = $('uploadVisibility').value.trim() || 'all';
    let doneCount = 0;
    // 批量上传：逐个提交入库，一个完成再传下一个，避免多文件同时压向量接口
    for (const file of files) {
        const item = document.createElement('li');
        item.className = 'list-group-item';
        item.textContent = '「' + file.name + '」处理中…';
        listEl.appendChild(item);
        try {
            const form = new FormData();
            form.append('file', file);
            form.append('visibility', visibility);
            const job = await api('/api/ingest-async', { method: 'POST', body: form, isForm: true });
            const done = await pollIngestJob(job.id);
            if (done.status === 'DONE') {
                item.textContent = '「' + done.source + '」已入库，' + done.chunks + ' 块，可见性 ' + done.visibility;
                item.classList.add('upload-ok');
                doneCount += 1;
            } else {
                item.textContent = '「' + done.source + '」入库失败：' + (done.error || '未知错误');
                item.classList.add('upload-fail');
            }
        } catch (err) {
            item.textContent = '「' + file.name + '」失败：' + err.message;
            item.classList.add('upload-fail');
        }
    }
    uploading = false;
    submitBtn.disabled = false;
    submitBtn.textContent = '上传入库';
    const resultEl = $('uploadResult');
    resultEl.hidden = false;
    resultEl.textContent = '已完成 ' + doneCount + ' / ' + files.length + ' 个文件';
    loadDocuments(0);
});

/** 每 2 秒轮询一次入库任务，直到 DONE 或 FAILED；最多等 10 分钟。 */
async function pollIngestJob(jobId) {
    for (let i = 0; i < 300; i++) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const response = await fetch('/api/ingest/jobs/' + jobId, {
            headers: { Authorization: 'Bearer ' + localStorage.getItem(TOKEN_KEY) },
        });
        if (response.status === 401 && await tryRefresh()) {
            continue;
        }
        if (!response.ok) {
            throw new Error('查询入库任务失败（' + response.status + '）');
        }
        const job = await response.json();
        if (job.status === 'DONE' || job.status === 'FAILED') {
            return job;
        }
    }
    throw new Error('入库超时，请在文档清单里确认是否已入库');
}

$('refreshDocsBtn').addEventListener('click', () => loadDocuments(docsPage));
$('docsStatusFilter').addEventListener('change', () => loadDocuments(0));
$('batchDeleteDocsBtn').addEventListener('click', () => batchDeleteDocuments());
$('refreshTrashBtn').addEventListener('click', () => loadTrash(trashPage));
$('batchRestoreTrashBtn').addEventListener('click', () => batchRestoreTrash());
$('batchPurgeTrashBtn').addEventListener('click', () => batchPurgeTrash());
$('batchDeleteFaqBtn').addEventListener('click', () =>
    runBatchDelete('/api/faq/batch-delete', selectedIds('faq-checkbox'), '标准答案', () => loadFaqs()));
$('batchDeleteEntriesBtn').addEventListener('click', () =>
    runBatchDelete('/api/knowledge/batch-delete', selectedIds('entry-checkbox'), '知识条目', () => loadEntries()));
$('batchDeleteSessionsBtn').addEventListener('click', () =>
    runBatchDelete('/api/sessions/batch-delete', selectedIds('session-checkbox'), '会话', () => refreshSessionList()));
$('prevPageBtn').addEventListener('click', () => loadDocuments(Math.max(0, docsPage - 1)));
$('nextPageBtn').addEventListener('click', () => loadDocuments(docsPage + 1));
$('prevTrashBtn').addEventListener('click', () => loadTrash(Math.max(0, trashPage - 1)));
$('nextTrashBtn').addEventListener('click', () => loadTrash(trashPage + 1));
$('refreshNotifBtn').addEventListener('click', () => loadNotifications(notifPage));
$('readAllNotifBtn').addEventListener('click', async () => {
    try {
        await api('/api/notifications/read-all', { method: 'POST' });
        loadNotifications(notifPage);
    } catch (e) {
        showError(e.message);
    }
});
$('prevNotifBtn').addEventListener('click', () => loadNotifications(Math.max(0, notifPage - 1)));
$('nextNotifBtn').addEventListener('click', () => loadNotifications(notifPage + 1));
$('refreshApprovalBtn').addEventListener('click', () => loadPending());
$('refreshAuditBtn').addEventListener('click', () => loadAuditLogs(auditPage));
$('prevAuditBtn').addEventListener('click', () => loadAuditLogs(Math.max(0, auditPage - 1)));
$('nextAuditBtn').addEventListener('click', () => loadAuditLogs(auditPage + 1));

$('createDepartmentForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await api('/api/admin/departments', {
            method: 'POST',
            body: { code: $('deptCode').value.trim(), name: $('deptName').value.trim(),
                parentCode: $('deptParent').value.trim() || null },
        });
        showSuccess('部门已创建');
        e.target.reset();
        loadDepartments();
    } catch (err) {
        showError(err.message);
    }
});

$('totpSetupBtn').addEventListener('click', async () => {
    try {
        const setup = await api('/api/auth/totp/setup', { method: 'POST' });
        $('totpSecret').textContent = setup.secret;
        $('totpUrl').textContent = setup.otpauthUrl;
        $('totpSecretBox').hidden = false;
    } catch (err) {
        showError(err.message);
    }
});

$('totpEnableForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await api('/api/auth/totp/enable', { method: 'POST', body: { code: $('totpCode').value.trim() } });
        showSuccess('双因素已启用，登录时需输入动态验证码');
        $('totpSecretBox').hidden = true;
        e.target.reset();
    } catch (err) {
        showError(err.message);
    }
});

$('totpDisableForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await api('/api/auth/totp/disable', { method: 'POST', body: { password: $('totpDisablePassword').value } });
        showSuccess('双因素已关闭');
        e.target.reset();
    } catch (err) {
        showError(err.message);
    }
});

$('createUserForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await api('/api/admin/users', {
            method: 'POST',
            body: {
                username: $('newUsername').value.trim(),
                password: $('newPassword').value,
                role: $('newRole').value,
                department: $('newDepartment').value.trim() || null,
            },
        });
        showSuccess('用户已创建');
        e.target.reset();
        loadUsers();
    } catch (err) {
        showError(err.message);
    }
});

$('changePasswordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await api('/api/auth/change-password', {
            method: 'POST',
            body: { oldPassword: $('oldPassword').value, newPassword: $('newPassword2').value },
        });
        showSuccess('密码已修改');
        e.target.reset();
    } catch (err) {
        showError(err.message);
    }
});

/* OIDC 回调：地址里带一次性换码时先换 Token 再进应用；换完把码从地址栏清掉。 */
async function handleOidcCallback() {
    const params = new URLSearchParams(location.search);
    const code = params.get('oidcCode');
    if (!code) {
        return;
    }
    try {
        const response = await fetch('/api/auth/oidc/exchange', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code }),
        });
        if (response.ok) {
            saveSession(await response.json());
        }
    } catch (e) {
        // 换码失败就走正常登录
    }
    history.replaceState(null, '', location.pathname);
}

$('createApiKeyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        const expiresDays = $('apiKeyExpires').value.trim();
        const created = await api('/api/admin/api-keys', {
            method: 'POST',
            body: {
                name: $('apiKeyName').value.trim(),
                scope: $('apiKeyScope').value,
                expiresInDays: expiresDays === '' ? null : Number(expiresDays),
            },
        });
        $('newApiKey').textContent = created.key;
        $('newApiKeyBox').hidden = false;
        e.target.reset();
        loadApiKeys();
    } catch (err) {
        showError(err.message);
    }
});

$('copyApiKeyBtn').addEventListener('click', async () => {
    try {
        await navigator.clipboard.writeText($('newApiKey').textContent);
        showSuccess('密钥已复制');
    } catch (e) {
        showError('复制失败，请手动选中复制');
    }
});

/* 已登录过则直接进应用（Token 8 小时有效，过期后接口 401 再回登录页）。 */
(async () => {
    // 会话历史已改存服务端，清掉旧版本浏览器里的遗留键
    localStorage.removeItem('kb.sessions');
    Object.keys(localStorage).forEach((key) => {
        if (key.indexOf('kb.messages.') === 0) {
            localStorage.removeItem(key);
        }
    });
    if (window.matchMedia('(max-width: 767px)').matches) {
        // 手机上没有 Shift+Enter 的讲究，占位文案说短一点
        $('question').placeholder = '输入问题…';
        // iOS 弹出软键盘时页面高度不变，按可视区域实时调整外壳高度，输入框才不会被键盘盖住
        const fitKeyboard = () => {
            document.documentElement.style.setProperty('--kb-app-height', window.visualViewport.height + 'px');
        };
        if (window.visualViewport) {
            fitKeyboard();
            window.visualViewport.addEventListener('resize', fitKeyboard);
        }
    }
    await handleOidcCallback();
    // OIDC 开了才显示企业登录按钮
    try {
        const status = await (await fetch('/api/auth/oidc/enabled')).json();
        $('oidcLoginBtn').hidden = !status.enabled;
    } catch (e) {
        // 查不到就当没开
    }
    try {
        const saved = JSON.parse(localStorage.getItem(USER_KEY) || 'null');
        if (saved && localStorage.getItem(TOKEN_KEY)) {
            currentUser = saved;
            showApp();
        } else {
            $('loginView').hidden = false;
        }
    } catch (e) {
        logout();
    }
})();
