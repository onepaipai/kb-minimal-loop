'use strict';

/* 核心：全局状态、接口调用与令牌续期、登录态、总览面板。 */

/* 聊天式前端：左侧会话列表 + 中央对话（消息气泡，流式逐字出），管理功能在侧边栏切换视图。
   登录 / 上传 / 清单 / 用户管理仍走后端 /api/**。样式底子是 Tabler，布局见 styles.css。 */

const TOKEN_KEY = 'kb.token';
const REFRESH_KEY = 'kb.refreshToken';
const USER_KEY = 'kb.user';
const DOCS_PAGE_SIZE = 20;

const $ = (id) => document.getElementById(id);
const messageEl = $('message');

let currentUser = null;
let docsPage = 0;
let trashPage = 0;
let auditPage = 0;
let notifPage = 0;
let asking = false;
let activeAskController = null;
let refreshPromise = null;
let currentSessionId = null;
let sessionRequestToken = 0;
/* 会话与消息缓存在内存里，唯一事实来源是服务端（跨设备同步） */
let cachedSessions = [];
let cachedMessages = [];
let editingEntryId = null;
let editingFaqId = null;

/** 顶部浮动提示：type 为 success / danger / warning / info，默认 info；旧调用只传文本仍然兼容。
    成功 3 秒、其余 6 秒后自动消失，手动关闭或新提示会重置计时。 */
function showMessage(text, type) {
    clearTimeout(messageTimer);
    const toast = messageEl;
    const kind = type || 'info';
    toast.className = 'kb-toast kb-toast-' + kind;
    $('messageText').textContent = text;
    toast.hidden = !text;
    if (text) {
        messageTimer = setTimeout(() => { toast.hidden = true; }, kind === 'success' ? 3000 : 6000);
    }
}

let messageTimer = null;

function showSuccess(text) {
    showMessage(text, 'success');
}

function showError(text) {
    showMessage(text, 'danger');
}

function showWarning(text) {
    showMessage(text, 'warning');
}

let pendingRequests = 0;
let progressTimer = null;

/** 顶部细进度条：有请求在途就显示，120ms 内完成的快请求不闪一下。 */
function trackRequest(delta) {
    pendingRequests += delta;
    clearTimeout(progressTimer);
    if (pendingRequests > 0) {
        progressTimer = setTimeout(() => { $('progressBar').classList.add('active'); }, 120);
    } else {
        $('progressBar').classList.remove('active');
    }
}

/** 带 Token 的请求；401 时先用 Refresh Token 换一对新 Token 再重试一次，还不行才回登录页。 */
async function api(path, { method = 'GET', body = null, isForm = false } = {}) {
    trackRequest(1);
    try {
        let response = await doApi(path, method, body, isForm);
        // 未登录时的 401 是业务错误（如登录接口密码错误），不走续期与登出，按普通报错把原因显示出来
        if (response.status === 401 && localStorage.getItem(TOKEN_KEY)) {
            if (await tryRefresh()) {
                response = await doApi(path, method, body, isForm);
            }
            if (response.status === 401) {
                logout('登录已过期，请重新登录');
                throw new Error('未登录');
            }
        }
        if (!response.ok) {
            let detail = '请求失败（' + response.status + '）';
            try {
                const err = await response.json();
                if (err.message) {
                    detail = err.message;
                }
            } catch (e) {
                // 错误体不是 JSON 时用状态码兜底
            }
            throw new Error(detail);
        }
        // 成功响应可能是空体（无内容端点），直接 json() 会抛语法错
        const text = await response.text();
        if (!text) {
            return null;
        }
        return JSON.parse(text);
    } finally {
        trackRequest(-1);
    }
}

function doApi(path, method, body, isForm) {
    const headers = {};
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) {
        headers.Authorization = 'Bearer ' + token;
    }
    let payload = body;
    if (payload && !isForm) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(payload);
    }
    return fetch(path, { method, headers, body: payload });
}

/** 用 Refresh Token 换一对新 Token；成功返回 true，失败返回 false（不抛错，调用方决定回登录页）。 */
async function tryRefresh() {
    if (refreshPromise) {
        return refreshPromise;
    }
    refreshPromise = (async () => {
        const refreshToken = localStorage.getItem(REFRESH_KEY);
        if (!refreshToken) {
            return false;
        }
        try {
            const response = await fetch('/api/auth/refresh', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ refreshToken }),
            });
            if (!response.ok) {
                return false;
            }
            saveSession(await response.json());
            return true;
        } catch (e) {
            return false;
        }
    })();
    try {
        return await refreshPromise;
    } finally {
        refreshPromise = null;
    }
}

function saveSession(login) {
    localStorage.setItem(TOKEN_KEY, login.token);
    if (login.refreshToken) {
        localStorage.setItem(REFRESH_KEY, login.refreshToken);
    }
    localStorage.setItem(USER_KEY, JSON.stringify(login));
    currentUser = login;
}

/** clearChat 只在主动点退出时清本页的会话缓存；服务端历史保留，重新登录还能看到。 */
function logout(message, clearChat = false) {
    const refreshToken = localStorage.getItem(REFRESH_KEY);
    if (refreshToken) {
        const accessToken = localStorage.getItem(TOKEN_KEY);
        const headers = { 'Content-Type': 'application/json' };
        if (accessToken) {
            headers.Authorization = 'Bearer ' + accessToken;
        }
        fetch('/api/auth/logout', {
            method: 'POST',
            headers,
            body: JSON.stringify({ refreshToken }),
        }).catch(() => {});
    }
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(USER_KEY);
    if (clearChat) {
        cachedSessions = [];
        cachedMessages = [];
        currentSessionId = null;
    }
    // 退出时中断还在生成的回答，避免人已经离开又弹出报错
    if (activeAskController) {
        activeAskController.abort();
    }
    currentUser = null;
    $('appView').hidden = true;
    $('loginView').hidden = false;
    showMessage(message || '');
}

function showApp() {
    $('loginView').hidden = true;
    $('appView').hidden = false;
    $('userInfo').textContent = currentUser.username + '（' + currentUser.role + '）';
    $('userAvatar').textContent = currentUser.username.charAt(0).toUpperCase();
    const deptBadge = $('deptBadge');
    if (currentUser.department) {
        deptBadge.hidden = false;
        deptBadge.textContent = currentUser.department;
    } else {
        deptBadge.hidden = true;
    }
    $('adminNavBtn').hidden = !(currentUser.role === 'ADMIN' || currentUser.role === 'DEPT_ADMIN');
    $('trashNavBtn').hidden = !(currentUser.role === 'ADMIN' || currentUser.role === 'DEPT_ADMIN');
    $('batchPurgeTrashBtn').hidden = currentUser.role !== 'ADMIN';
    $('approvalNavBtn').hidden = !(currentUser.role === 'ADMIN' || currentUser.role === 'DEPT_ADMIN');
    $('entriesNavBtn').hidden = currentUser.role === 'USER';
    $('faqNavBtn').hidden = !(currentUser.role === 'ADMIN' || currentUser.role === 'DEPT_ADMIN');
    $('missNavBtn').hidden = !(currentUser.role === 'ADMIN' || currentUser.role === 'DEPT_ADMIN');
    $('deptNavBtn').hidden = currentUser.role !== 'ADMIN';
    $('auditNavBtn').hidden = currentUser.role !== 'ADMIN';
    $('apikeysNavBtn').hidden = currentUser.role !== 'ADMIN';
    // 普通用户没有上传权限，不再给出点了只会报 403 的入口
    $('quickUploadBtn').hidden = currentUser.role === 'USER';
    ensureSession();
    showView('dashboard'); // 切到总览时自动刷新统计
    loadDocuments(0);
    refreshNotifBadge();
    if (currentUser.role === 'ADMIN' || currentUser.role === 'DEPT_ADMIN') {
        loadUsers();
    }
    if (currentUser.role === 'ADMIN') {
        loadDepartments();
        loadAuditLogs(0);
    }
}

/** 总览统计全部来自真实接口：文档总数与块数来自 /api/documents，用户数来自 /api/admin/users。 */
async function loadDashboard() {
    $('statDept').textContent = currentUser.department || '全部';
    try {
        const data = await api('/api/documents?page=0&size=100');
        $('statDocs').textContent = data.total;
        const chunks = (data.documents || []).reduce((sum, d) => sum + d.chunks, 0);
        $('statChunks').textContent = data.total > (data.documents || []).length ? chunks + '+' : chunks;
        const tbody = $('recentDocsTable').querySelector('tbody');
        tbody.textContent = '';
        const docs = data.documents || [];
        toggleEmpty('recentDocsEmpty', docs.length > 0);
        docs.slice(0, 5).forEach((doc) => {
            const row = document.createElement('tr');
            const source = document.createElement('td');
            source.textContent = doc.source;
            const chunkCell = document.createElement('td');
            chunkCell.textContent = doc.chunks;
            const visibility = document.createElement('td');
            visibility.textContent = doc.visibility;
            row.append(source, chunkCell, visibility);
            tbody.appendChild(row);
        });
    } catch (e) {
        showError(e.message);
    }
    if (currentUser.role === 'ADMIN') {
        try {
            const users = await api('/api/admin/users');
            $('statUsersCard').hidden = false;
            $('statUsers').textContent = users.length;
        } catch (e) {
            // 用户数拿不到不影响总览其余内容
        }
    }
    if (currentUser.role === 'ADMIN' || currentUser.role === 'DEPT_ADMIN') {
        try {
            const pending = await api('/api/documents?status=pending&page=0&size=1');
            $('statPendingCard').hidden = false;
            $('statPending').textContent = pending.total;
        } catch (e) {
            // 待审批数拿不到不影响总览其余内容
        }
    }
    if (currentUser.role === 'ADMIN') {
        try {
            const stats = await api('/api/admin/feedback/stats');
            $('statFeedbackCard').hidden = false;
            $('statFeedback').textContent = stats.total === 0
                ? '—' : Math.round(stats.helpfulRate * 100) + '%';
        } catch (e) {
            // 好评率拿不到不影响总览其余内容
        }
        loadTrend();
    }
}
