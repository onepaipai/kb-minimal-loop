package com.example.rag.service;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import com.example.rag.dto.ReferenceHit;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** 会话历史（UI 层）：问答与回答落库，跨设备同步；与 chat_memory（喂模型、24 小时清理）相互独立，长期保留。 保存失败只打 WARN，不影响问答主流程（与审计日志同一策略）。 */
@Service
public class ChatSessionService {

    private static final Logger log = LoggerFactory.getLogger(ChatSessionService.class);
    private static final int MAX_TITLE_LENGTH = 30;
    private static final int MAX_CONTENT_LENGTH = 8000;
    /** 会话清单上限：最近更新的 100 个 */
    private static final int LIST_LIMIT = 100;
    /** 单会话消息回放上限 */
    private static final int MESSAGE_LIMIT = 200;

    private final JdbcTemplate jdbcTemplate;
    private final ObjectMapper objectMapper;

    public ChatSessionService(JdbcTemplate jdbcTemplate, ObjectMapper objectMapper) {
        this.jdbcTemplate = jdbcTemplate;
        this.objectMapper = objectMapper;
    }

    /** 会话清单条目：会话号、标题（首问截断）、最近更新时间。 */
    public record SessionItem(String id, String title, OffsetDateTime updatedAt) {
    }

    /** 消息回放条目：id 供收藏/删除，user / assistant，assistant 带 refs（引用命中，JSONB 存回）。 */
    public record MessageItem(String id, String role, String content, List<ReferenceHit> refs,
                              boolean starred, OffsetDateTime createdAt) {
    }

    public record FeedbackMessage(String question, String answer) {
    }

    /** 收藏条目：一条助手回答及其所属会话、来源问题。 */
    public record StarredItem(String id, String sessionId, String content, List<ReferenceHit> refs,
                              OffsetDateTime createdAt) {
    }

    /** 落一轮问答：会话不存在则建（标题取首问），存在只刷更新时间；先插用户消息再插回答，refs 存 JSONB。 sessionId 为空直接跳过（不建会话）。 */
    public void append(String username, String sessionId, String department, String question,
                       String answer, List<ReferenceHit> hits) {
        appendQuestion(username, sessionId, department, question);
        completeAnswer(username, sessionId, answer, hits);
    }

    /** 提问即落库：会话不存在则建（标题取首问），先插用户消息；回答生成完再调 completeAnswer 补上助手消息。 sessionId 为空直接跳过（不建会话）；保存失败只打 WARN，不影响问答主流程。 */
    public void appendQuestion(String username, String sessionId, String department, String question) {
        if (sessionId == null || sessionId.isBlank()) {
            return;
        }
        String cleanSessionId = sessionId.trim();
        try {
            jdbcTemplate.update("INSERT INTO chat_session(username, id, title, department) VALUES (?, ?, ?, ?) "
                            + "ON CONFLICT (username, id) DO UPDATE SET updated_at = now()",
                    username, cleanSessionId, truncate(question, MAX_TITLE_LENGTH), department);
            jdbcTemplate.update("INSERT INTO chat_message(id, username, session_id, role, content, refs) "
                            + "VALUES (?, ?, ?, ?, ?, ?::jsonb)",
                    UUID.randomUUID(), username, cleanSessionId, "user",
                    truncate(question, MAX_CONTENT_LENGTH), null);
        } catch (Exception e) {
            log.warn("会话提问保存失败 user={} session={}", username, cleanSessionId, e);
        }
    }

    /** 回答生成完成后补写助手消息（含 refs）；sessionId 为空或写库失败都不影响问答主流程。 */
    public void completeAnswer(String username, String sessionId, String answer, List<ReferenceHit> hits) {
        if (sessionId == null || sessionId.isBlank()) {
            return;
        }
        String cleanSessionId = sessionId.trim();
        try {
            jdbcTemplate.update("INSERT INTO chat_message(id, username, session_id, role, content, refs) "
                            + "VALUES (?, ?, ?, ?, ?, ?::jsonb)",
                    UUID.randomUUID(), username, cleanSessionId, "assistant",
                    truncate(answer, MAX_CONTENT_LENGTH), toJson(hits));
            jdbcTemplate.update("UPDATE chat_session SET updated_at = now() WHERE username = ? AND id = ?",
                    username, cleanSessionId);
        } catch (Exception e) {
            log.warn("会话回答保存失败 user={} session={}", username, cleanSessionId, e);
        }
    }

    /** 我的会话清单：最近更新在前。 */
    public List<SessionItem> list(String username) {
        return jdbcTemplate.query(
                "SELECT id, title, updated_at FROM chat_session WHERE username = ? "
                        + "ORDER BY updated_at DESC LIMIT " + LIST_LIMIT,
                (rs, rowNum) -> new SessionItem(rs.getString("id"), rs.getString("title"),
                        rs.getObject("updated_at", OffsetDateTime.class)),
                username);
    }

    /** 某个会话的消息（只查自己的）：取最新的 200 条，按时间正序返回。 */
    public List<MessageItem> messages(String username, String sessionId) {
        List<MessageItem> messages = jdbcTemplate.query(
                "SELECT id, role, content, refs, starred, created_at FROM chat_message "
                        + "WHERE username = ? AND session_id = ? ORDER BY created_at DESC LIMIT " + MESSAGE_LIMIT,
                (rs, rowNum) -> new MessageItem(rs.getString("id"), rs.getString("role"), rs.getString("content"),
                        fromJson(rs.getString("refs")), rs.getBoolean("starred"),
                        rs.getObject("created_at", OffsetDateTime.class)),
                username, sessionId.trim());
        java.util.Collections.reverse(messages);
        return messages;
    }

    /** 按消息 ID 取服务端保存的问答原文，反馈接口用它替代客户端提交的文本。 */
    public Optional<FeedbackMessage> findFeedbackMessage(String username, UUID messageId) {
        List<FeedbackMessage> rows = jdbcTemplate.query(
                "SELECT a.content AS answer, (SELECT q.content FROM chat_message q "
                        + "WHERE q.username = a.username AND q.session_id = a.session_id AND q.role = 'user' "
                        + "AND q.created_at <= a.created_at ORDER BY q.created_at DESC LIMIT 1) AS question "
                        + "FROM chat_message a WHERE a.id = ? AND a.username = ? AND a.role = 'assistant'",
                (rs, rowNum) -> new FeedbackMessage(rs.getString("question"), rs.getString("answer")),
                messageId, username);
        if (rows.isEmpty() || rows.get(0).question() == null) {
            return Optional.empty();
        }
        return Optional.of(rows.get(0));
    }

    /** 删除单条消息：按 username + id 隔离，删自己的；返回是否确有删除。 */
    public boolean deleteMessage(String username, UUID messageId) {
        return jdbcTemplate.update("DELETE FROM chat_message WHERE username = ? AND id = ?",
                username, messageId) > 0;
    }

    /** 设置某条消息的收藏标记：只改自己的消息。 */
    public boolean setStarred(String username, UUID messageId, boolean starred) {
        return jdbcTemplate.update("UPDATE chat_message SET starred = ? WHERE username = ? AND id = ?",
                starred, username, messageId) > 0;
    }

    /** 收藏清单：最近收藏的 100 条助手回答（跨会话）。 */
    public List<StarredItem> starred(String username) {
        return jdbcTemplate.query(
                "SELECT id, session_id, content, refs, created_at FROM chat_message "
                        + "WHERE username = ? AND starred = TRUE AND role = 'assistant' "
                        + "ORDER BY created_at DESC LIMIT 100",
                (rs, rowNum) -> new StarredItem(rs.getString("id"), rs.getString("session_id"),
                        rs.getString("content"), fromJson(rs.getString("refs")),
                        rs.getObject("created_at", OffsetDateTime.class)), username);
    }

    /** 删除会话与它的全部消息：返回会话是否存在。 */
    public boolean delete(String username, String sessionId) {
        int deleted = jdbcTemplate.update("DELETE FROM chat_session WHERE username = ? AND id = ?",
                username, sessionId.trim());
        jdbcTemplate.update("DELETE FROM chat_message WHERE username = ? AND session_id = ?",
                username, sessionId.trim());
        return deleted > 0;
    }

    /** 引用命中列表转 JSON 字符串（JSONB 入参），失败返回 null（消息照存，只是回看不带引用）。 */
    private String toJson(List<ReferenceHit> hits) {
        if (hits == null || hits.isEmpty()) {
            return null;
        }
        try {
            return objectMapper.writeValueAsString(hits);
        } catch (Exception e) {
            log.warn("引用序列化失败，本条消息不存引用", e);
            return null;
        }
    }

    /** JSONB 字符串转回引用命中列表，失败返回 null。 */
    private List<ReferenceHit> fromJson(String json) {
        if (json == null || json.isBlank()) {
            return null;
        }
        try {
            return objectMapper.readValue(json, new TypeReference<List<ReferenceHit>>() {
            });
        } catch (Exception e) {
            log.warn("引用反序列化失败，本条消息回看不带引用", e);
            return null;
        }
    }

    private static String truncate(String text, int maxLength) {
        if (text == null) {
            return "";
        }
        if (text.length() > maxLength) {
            return text.substring(0, maxLength);
        }
        return text;
    }
}
