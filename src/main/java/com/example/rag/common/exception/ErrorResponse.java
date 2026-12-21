package com.example.rag.common.exception;

import java.time.Instant;

/** 统一错误体：不含堆栈。code 为 6 位数字，按 HTTP 状态码扩展（status * 1000 + 1）。 */
public record ErrorResponse(Instant timestamp, int status, String code, String message, String path) {

    public static ErrorResponse of(int status, String message, String path) {
        return new ErrorResponse(Instant.now(), status, codeOf(status), message, path);
    }

    /** 6 位错误码：HTTP 状态码补 3 位序号，如 400 → 400001、500 → 500001。 */
    public static String codeOf(int status) {
        return String.format("%d%03d", status, 1);
    }
}
