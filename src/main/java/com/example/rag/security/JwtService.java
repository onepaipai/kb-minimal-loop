package com.example.rag.security;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Date;
import java.util.HexFormat;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/** JWT 签发与校验：HS256，Token 有效期 8 小时。 密钥走环境变量 JWT_SECRET（至少 32 个字符）；未配置时拒绝启动，避免重启后产生不可控的 Token 失效。 */
@Service
public class JwtService {

    /** Token 有效期 8 小时 */
    private static final long TOKEN_VALIDITY_MILLIS = 8 * 60 * 60 * 1000L;

    private final javax.crypto.SecretKey signingKey;

    public JwtService(@Value("${JWT_SECRET:}") String configuredSecret) {
        if (configuredSecret == null || configuredSecret.isBlank()) {
            throw new IllegalStateException("生产环境必须配置至少 32 个字符的 JWT_SECRET");
        } else if (configuredSecret.length() < 32) {
            throw new IllegalStateException("JWT_SECRET 至少 32 个字符");
        } else {
            this.signingKey = Keys.hmacShaKeyFor(configuredSecret.getBytes(StandardCharsets.UTF_8));
        }
    }

    public String createToken(UserPrincipal user) {
        Date now = new Date();
        return Jwts.builder()
                .subject(user.username())
                .claim("role", user.role())
                .claim("department", user.department())
                .claim("tokenVersion", user.tokenVersion() == null ? 0 : user.tokenVersion())
                .issuedAt(now)
                .expiration(new Date(now.getTime() + TOKEN_VALIDITY_MILLIS))
                .signWith(signingKey)
                .compact();
    }

    /** 校验失败（过期、签名不对、格式不对）返回 null，调用方按未登录处理。 */
    public UserPrincipal parseToken(String token) {
        try {
            Claims claims = Jwts.parser()
                    .verifyWith(signingKey)
                    .build()
                    .parseSignedClaims(token)
                    .getPayload();
            return new UserPrincipal(claims.getSubject(), claims.get("role", String.class),
                    claims.get("department", String.class), claims.get("tokenVersion", Integer.class));
        } catch (JwtException | IllegalArgumentException e) {
            return null;
        }
    }

    /** 为问答反馈签发短小的服务端凭证，凭证只允许提交同一用户、同一问答内容。 */
    public String createFeedbackToken(String username, String question, String answer) {
        Date now = new Date();
        return Jwts.builder()
                .subject(username)
                .claim("feedbackHash", feedbackHash(username, question, answer))
                .issuedAt(now)
                .expiration(new Date(now.getTime() + 30L * 24 * 60 * 60 * 1000))
                .signWith(signingKey)
                .compact();
    }

    /** 校验反馈凭证，过期、签名错误或问答内容被篡改都返回 false。 */
    public boolean verifyFeedbackToken(String token, String username, String question, String answer) {
        try {
            Claims claims = Jwts.parser().verifyWith(signingKey).build()
                    .parseSignedClaims(token).getPayload();
            String actual = claims.get("feedbackHash", String.class);
            String expected = feedbackHash(username, question, answer);
            return username.equals(claims.getSubject())
                    && MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8),
                    actual == null ? new byte[0] : actual.getBytes(StandardCharsets.UTF_8));
        } catch (JwtException | IllegalArgumentException e) {
            return false;
        }
    }

    private static String feedbackHash(String username, String question, String answer) {
        try {
            String value = String.valueOf(username) + '\0' + String.valueOf(question)
                    + '\0' + String.valueOf(answer);
            return HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 不可用", e);
        }
    }

    public long validitySeconds() {
        return TOKEN_VALIDITY_MILLIS / 1000;
    }
}
