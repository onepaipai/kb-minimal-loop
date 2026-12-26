'use strict';

/* 内容维护：在线知识条目与置顶标准答案。 */

let entryCategoryFilterValue = '';
let entryTagFilterValue = '';

async function loadEntries() {
    try {
        const params = new URLSearchParams();
        if (entryCategoryFilterValue) {
            params.set('category', entryCategoryFilterValue);
        }
        if (entryTagFilterValue) {
            params.set('tag', entryTagFilterValue);
        }
        const query = params.toString();
        const entries = await api('/api/knowledge' + (query ? '?' + query : ''));
        $('entriesInfo').textContent = '共 ' + entries.length + ' 条';
        const tbody = $('entriesTable').querySelector('tbody');
        tbody.textContent = '';
        if ((entries || []).length === 0) {
            appendEmptyRow(tbody, 8, '暂无知识条目');
        }
        (entries || []).forEach((entry) => {
            const row = document.createElement('tr');
            const select = document.createElement('td');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'entry-checkbox';
            checkbox.dataset.id = entry.id;
            // 编辑/删除后端有权限校验（管理员全部、部门管理员本部门、本人可改自己的），无权限就不渲染按钮
            const canManage = currentUser && (currentUser.role === 'ADMIN' || currentUser.role === 'DEPT_ADMIN'
                || entry.username === currentUser.username);
            checkbox.disabled = !canManage;
            checkbox.setAttribute('aria-label', '选择「' + entry.title + '」');
            select.appendChild(checkbox);
            const title = document.createElement('td');
            title.textContent = entry.title;
            const category = document.createElement('td');
            category.textContent = entry.category || '—';
            const tags = document.createElement('td');
            tags.textContent = entry.tags || '—';
            const visibility = document.createElement('td');
            visibility.textContent = entry.visibility;
            const status = document.createElement('td');
            status.appendChild(statusBadge(entry.status));
            const updated = document.createElement('td');
            updated.textContent = formatTime(entry.updatedAt);
            const action = document.createElement('td');
            if (canManage) {
                const edit = document.createElement('button');
                edit.type = 'button';
                edit.className = 'btn btn-outline-secondary btn-sm btn-quiet';
                edit.textContent = '编辑';
                edit.addEventListener('click', () => editEntry(entry.id));
                const del = document.createElement('button');
                del.type = 'button';
                del.className = 'btn btn-outline-danger btn-sm ms-1';
                del.textContent = '删除';
                del.addEventListener('click', () => deleteEntry(entry.id, entry.title));
                action.append(edit, del);
            }
            row.append(select, title, category, tags, visibility, status, updated, action);
            tbody.appendChild(row);
        });
        tableRendered('entriesTable');
    } catch (e) {
        showError(e.message);
    }
}

/** 点编辑：拉全文回填表单，标题锁定（标题即来源，改名等于新建）。 */
async function editEntry(id) {
    try {
        const entry = await api('/api/knowledge/' + id);
        editingEntryId = id;
        $('entryTitle').value = entry.title;
        $('entryTitle').disabled = true;
        $('entryCategory').value = entry.category || '';
        $('entryTags').value = entry.tags || '';
        $('entryVisibility').value = entry.visibility || 'all';
        $('entryContent').value = entry.content || '';
        $('entrySubmitBtn').textContent = '保存修改';
        $('entryCancelEditBtn').hidden = false;
        // 表单在清单上方，点下面的“编辑”后把视线带回表单
        $('entryContent').focus({ preventScroll: true });
        $('entryForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) {
        showError(e.message);
    }
}

function resetEntryForm() {
    editingEntryId = null;
    $('entryForm').reset();
    $('entryVisibility').value = 'all';
    $('entryTitle').disabled = false;
    $('entrySubmitBtn').textContent = '保存入库';
    $('entryCancelEditBtn').hidden = true;
}

async function deleteEntry(id, title) {
    const ok = await kbAsk({
        title: '删除知识条目',
        message: '确定删除「' + title + '」吗？它的检索块会一起删除，且无法恢复。',
        okText: '删除',
        danger: true,
    });
    if (!ok) {
        return;
    }
    try {
        await api('/api/knowledge/' + id, { method: 'DELETE' });
        showSuccess('已删除「' + title + '」');
        loadEntries();
    } catch (e) {
        showError(e.message);
    }
}

$('entryForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {
        title: $('entryTitle').value.trim(),
        content: $('entryContent').value,
        category: $('entryCategory').value.trim() || null,
        tags: $('entryTags').value.trim() || null,
        visibility: $('entryVisibility').value.trim() || 'all',
    };
    try {
        let result;
        if (editingEntryId) {
            delete body.title;
            result = await api('/api/knowledge/' + editingEntryId, { method: 'PUT', body });
        } else {
            result = await api('/api/knowledge', { method: 'POST', body });
        }
        showSuccess('「' + result.title + '」已入库，' + result.chunks + ' 块，状态：' + statusText(result.status));
        resetEntryForm();
        loadEntries();
    } catch (err) {
        showError(err.message);
    }
});

$('entryCancelEditBtn').addEventListener('click', resetEntryForm);


$('refreshEntriesBtn').addEventListener('click', () => loadEntries());

/* ---------------- 标准答案（置顶 FAQ） ---------------- */

function faqStatusText(enabled) {
    if (enabled) {
        return '启用中';
    }
    return '已停用';
}

async function loadFaqs() {
    try {
        const faqs = await api('/api/faq');
        $('faqInfo').textContent = '共 ' + faqs.length + ' 条';
        const tbody = $('faqTable').querySelector('tbody');
        tbody.textContent = '';
        if ((faqs || []).length === 0) {
            appendEmptyRow(tbody, 7, '暂无标准答案');
        }
        (faqs || []).forEach((faq) => {
            const row = document.createElement('tr');
            const select = document.createElement('td');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'faq-checkbox';
            checkbox.dataset.id = faq.id;
            checkbox.setAttribute('aria-label', '选择「' + faq.question + '」');
            select.appendChild(checkbox);
            const question = document.createElement('td');
            question.textContent = faq.question;
            const keywords = document.createElement('td');
            keywords.textContent = faq.keywords || '—';
            const department = document.createElement('td');
            department.textContent = faq.department;
            const status = document.createElement('td');
            status.appendChild(enabledBadge(faq.enabled, '启用中', '已停用'));
            const updated = document.createElement('td');
            updated.textContent = formatTime(faq.updatedAt);
            const action = document.createElement('td');
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.className = 'btn btn-outline-secondary btn-sm btn-quiet';
            edit.textContent = '编辑';
            edit.addEventListener('click', () => editFaq(faq));
            const toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.className = 'btn btn-outline-secondary btn-sm btn-quiet ms-1';
            if (faq.enabled) {
                toggle.textContent = '停用';
            } else {
                toggle.textContent = '启用';
            }
            toggle.addEventListener('click', () => toggleFaq(faq));
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'btn btn-outline-danger btn-sm ms-1';
            del.textContent = '删除';
            del.addEventListener('click', () => deleteFaq(faq.id, faq.question));
            action.append(edit, toggle, del);
            row.append(select, question, keywords, department, status, updated, action);
            tbody.appendChild(row);
        });
        tableRendered('faqTable');
    } catch (e) {
        showError(e.message);
    }
}

function editFaq(faq) {
    editingFaqId = faq.id;
    $('faqQuestion').value = faq.question;
    $('faqQuestion').disabled = true;
    $('faqKeywords').value = faq.keywords || '';
    $('faqDepartment').value = faq.department || 'all';
    $('faqEnabled').checked = faq.enabled;
    $('faqAnswer').value = faq.answer || '';
    $('faqSubmitBtn').textContent = '保存修改';
    $('faqCancelEditBtn').hidden = false;
    $('faqEnabledBox').hidden = false;
    // 表单在清单上方，点下面的“编辑”后把视线带回表单
    $('faqAnswer').focus({ preventScroll: true });
    $('faqForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function resetFaqForm() {
    editingFaqId = null;
    $('faqForm').reset();
    $('faqDepartment').value = 'all';
    $('faqEnabled').checked = true;
    $('faqQuestion').disabled = false;
    $('faqSubmitBtn').textContent = '保存';
    $('faqCancelEditBtn').hidden = true;
    $('faqEnabledBox').hidden = true;
}

/** 把某个问题预填进标准答案表单（差评回答/盲区问题一键转入）。 */
function prefillFaq(question) {
    resetFaqForm();
    $('faqQuestion').value = question;
    showView('faq');
    $('faqAnswer').focus({ preventScroll: true });
    $('faqForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function toggleFaq(faq) {
    try {
        await api('/api/faq/' + faq.id, { method: 'PUT', body: { enabled: !faq.enabled } });
        if (faq.enabled) {
            showSuccess('「' + faq.question + '」已停用');
        } else {
            showSuccess('「' + faq.question + '」已启用');
        }
        loadFaqs();
    } catch (e) {
        showError(e.message);
    }
}

async function deleteFaq(id, question) {
    const ok = await kbAsk({
        title: '删除标准答案',
        message: '确定删除「' + question + '」吗？删除后无法恢复。',
        okText: '删除',
        danger: true,
    });
    if (!ok) {
        return;
    }
    try {
        await api('/api/faq/' + id, { method: 'DELETE' });
        showSuccess('已删除「' + question + '」');
        loadFaqs();
    } catch (e) {
        showError(e.message);
    }
}
