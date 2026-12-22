package com.example.rag.security;

import java.time.Instant;
import java.util.Optional;

/** OIDC 一次性换码：登录回调只发一个 5 分钟有效的码，前端凭码换 Token，码本身不进 URL 之外的地方。 */
public interface OidcCodeStore {

    record OidcCodeRow(String codeHash, String username, Instant expiresAt, boolean used) {
    }

    void save(String codeHash, String username, Instant expiresAt);

    Optional<OidcCodeRow> find(String codeHash);

    /** 原子消费仍有效的一次性换码；并发请求只能有一个成功。 */
    default Optional<OidcCodeRow> consume(String codeHash, Instant now) {
        Optional<OidcCodeRow> row = find(codeHash);
        if (row.isEmpty() || row.get().used() || !row.get().expiresAt().isAfter(now)) {
            return Optional.empty();
        }
        markUsed(codeHash);
        return Optional.of(row.get());
    }

    void markUsed(String codeHash);

    void deleteExpired();
}
