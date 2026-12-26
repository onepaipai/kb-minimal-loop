'use strict';

/* 文档管理：清单、删除、回滚与待审批列表。 */

async function loadDocuments(page) {
    docsPage = page;
    const filter = $('docsStatusFilter');
    const statusQuery = filter && filter.value ? '&status=' + encodeURIComponent(filter.value) : '';
    try {
        const data = await api('/api/documents?page=' + page + '&size=' + DOCS_PAGE_SIZE + statusQuery);
        const tbody = $('docsTable').querySelector('tbody');
        tbody.textContent = '';
        const docs = data.documents || [];
        toggleEmpty('docsEmpty', docs.length > 0);
        docs.forEach((doc) => {
            const row = document.createElement('tr');
            const select = document.createElement('td');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'doc-checkbox';
            checkbox.dataset.source = doc.source;
            const canManage = currentUser && (currentUser.role === 'ADMIN'
                || (currentUser.role === 'DEPT_ADMIN' && currentUser.department === doc.visibility));
            checkbox.disabled = !canManage;
            checkbox.setAttribute('aria-label', '选择「' + doc.source + '」');
            select.appendChild(checkbox);
            const source = document.createElement('td');
            source.textContent = doc.source;
            const chunks = document.createElement('td');
            chunks.textContent = doc.chunks;
            const visibility = document.createElement('td');
            visibility.textContent = doc.visibility;
            const statusCell = document.createElement('td');
            statusCell.appendChild(statusBadge(doc.status));
            const version = document.createElement('td');
            version.textContent = 'v' + doc.version;
            const action = document.createElement('td');
            const canDelete = canManage;
            if (doc.hasBlob) {
                const download = document.createElement('button');
                download.type = 'button';
                download.className = 'btn btn-outline-primary btn-sm';
                download.textContent = '下载';
                download.addEventListener('click', () => downloadDocument(doc.source));
                action.appendChild(download);
            }
            // 次要操作用无边框的轻按钮，一行里放几个也不显得杂乱
            const preview = document.createElement('button');
            preview.type = 'button';
            preview.className = 'btn btn-outline-secondary btn-sm btn-quiet ms-1';
            preview.textContent = '预览';
            preview.addEventListener('click', () => previewDocument(doc.source));
            action.appendChild(preview);
            if (canDelete) {
                const del = document.createElement('button');
                del.type = 'button';
                del.className = 'btn btn-outline-danger btn-sm ms-1';
                del.textContent = '删除';
                del.addEventListener('click', () => deleteDocument(doc.source));
                action.appendChild(del);
            }
            const canApprove = canManage;
            if (canApprove && doc.version > 1) {
                const rollback = document.createElement('button');
                rollback.type = 'button';
                rollback.className = 'btn btn-outline-secondary btn-sm btn-quiet ms-1';
                rollback.textContent = '回滚';
                rollback.addEventListener('click', () => rollbackDocument(doc.source, doc.version));
                action.appendChild(rollback);
                const compare = document.createElement('button');
                compare.type = 'button';
                compare.className = 'btn btn-outline-secondary btn-sm btn-quiet ms-1';
                compare.textContent = '版本对比';
                compare.addEventListener('click', () => openVersionCompare(doc.source, doc.version));
                action.appendChild(compare);
            }
            row.append(select, source, chunks, visibility, statusCell, version, action);
            tbody.appendChild(row);
        });
        const totalPages = Math.max(1, Math.ceil(data.total / DOCS_PAGE_SIZE));
        $('pageInfo').textContent = '第 ' + (page + 1) + ' / ' + totalPages + ' 页，共 ' + data.total + ' 篇';
        $('prevPageBtn').disabled = page <= 0;
        $('nextPageBtn').disabled = (page + 1) * DOCS_PAGE_SIZE >= data.total;
        tableRendered('docsTable');
    } catch (e) {
        showError(e.message);
    }
}

async function deleteDocument(source) {
    const ok = await kbAsk({
        title: '移入回收站',
        message: '确定将「' + source + '」移入回收站吗？回收站里的文档不参与问答，可随时恢复。',
        okText: '移入回收站',
        danger: true,
    });
    if (!ok) {
        return;
    }
    try {
        const result = await api('/api/document?source=' + encodeURIComponent(source), { method: 'DELETE' });
        showSuccess('已移入回收站「' + source + '」，共 ' + result.deletedChunks + ' 块');
        loadDocuments(docsPage);
        if (!$('trashView').hidden) {
            loadTrash(trashPage);
        }
    } catch (e) {
        showError(e.message);
    }
}

/** 回滚：旧版列成下拉让管理员直接选（最近的旧版排在最前），回滚后刷新清单。 */
async function rollbackDocument(source, currentVersion) {
    try {
        const data = await api('/api/document/versions?source=' + encodeURIComponent(source));
        const oldVersions = (data.versions || []).filter((v) => v < currentVersion);
        if (oldVersions.length === 0) {
            showWarning('「' + source + '」没有可回滚的旧版');
            return;
        }
        const options = oldVersions.slice().reverse().map((v) => ({ value: String(v), label: 'v' + v }));
        const picked = await kbAsk({
            title: '回滚「' + source + '」',
            message: '当前是 v' + currentVersion + '，回滚后当前版会被所选的旧版替换。没审批过的旧版回滚后仍是待审批，不会直接发布。',
            okText: '回滚',
            danger: true,
            input: { type: 'select', label: '回滚到哪个版本', value: options[0].value, options },
        });
        if (picked === null) {
            return;
        }
        const result = await api('/api/document/rollback?source=' + encodeURIComponent(source)
            + '&version=' + picked, { method: 'POST' });
        showSuccess('已回滚「' + source + '」到 v' + result.version + '，共 ' + result.chunks + ' 块');
        loadDocuments(docsPage);
    } catch (e) {
        showError(e.message);
    }
}

/* ---------------- 待审批 ---------------- */

async function loadPending() {
    try {
        const data = await api('/api/documents?status=pending&page=0&size=100');
        const tbody = $('approvalTable').querySelector('tbody');
        tbody.textContent = '';
        const pendingDocs = data.documents || [];
        if (pendingDocs.length === 0) {
            appendEmptyRow(tbody, 6, '暂无待审批文档');
        }
        pendingDocs.forEach((doc) => {
            const row = document.createElement('tr');
            const select = document.createElement('td');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'approval-checkbox';
            checkbox.dataset.source = doc.source;
            checkbox.setAttribute('aria-label', '选择「' + doc.source + '」');
            select.appendChild(checkbox);
            const source = document.createElement('td');
            source.textContent = doc.source;
            const chunks = document.createElement('td');
            chunks.textContent = doc.chunks;
            const visibility = document.createElement('td');
            visibility.textContent = doc.visibility;
            const version = document.createElement('td');
            version.textContent = 'v' + doc.version;
            const action = document.createElement('td');
            const approve = document.createElement('button');
            approve.type = 'button';
            approve.className = 'btn btn-primary btn-sm me-1';
            approve.textContent = '批准';
            approve.addEventListener('click', () => reviewDocument(doc.source, 'approve'));
            const reject = document.createElement('button');
            reject.type = 'button';
            reject.className = 'btn btn-outline-danger btn-sm';
            reject.textContent = '驳回';
            reject.addEventListener('click', () => reviewDocument(doc.source, 'reject'));
            action.append(approve, reject);
            row.append(select, source, chunks, visibility, version, action);
            tbody.appendChild(row);
        });
        tableRendered('approvalTable');
    } catch (e) {
        showError(e.message);
    }
}

async function reviewDocument(source, decision) {
    try {
        let path = '/api/document/' + decision + '?source=' + encodeURIComponent(source);
        if (decision === 'reject') {
            const reason = await kbAsk({
                title: '驳回「' + source + '」',
                message: '驳回后这篇文档不参与问答，上传人会收到结果通知。',
                okText: '驳回',
                danger: true,
                input: { label: '驳回理由（可留空）' },
            });
            if (reason === null) {
                return;
            }
            if (reason.trim()) {
                path += '&reason=' + encodeURIComponent(reason.trim());
            }
        }
        await api(path, { method: 'POST' });
        if (decision === 'approve') {
            showSuccess('「' + source + '」已批准发布');
        } else {
            showSuccess('「' + source + '」已驳回');
        }
        loadPending();
        loadDocuments(docsPage);
    } catch (e) {
        showError(e.message);
    }
}
