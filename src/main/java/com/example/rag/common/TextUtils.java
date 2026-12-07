package com.example.rag.common;

/** 跨层共用的字符串处理。 */
public final class TextUtils {

    private TextUtils() {
    }

    /** 去掉首尾空白；null 或空串返回 null，用于把“没填”的入参统一成 null。 */
    public static String blankToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        if (trimmed.isEmpty()) {
            return null;
        }
        return trimmed;
    }

    /**
     * 逗号或分号分隔的多值归一：按中英文逗号与分号拆开、去空格、忽略空段，
     * 重新用英文逗号连接；全部为空时返回 null。标签与匹配关键词共用这一套规则。
     */
    public static String normalizeList(String value) {
        String cleaned = blankToNull(value);
        if (cleaned == null) {
            return null;
        }
        StringBuilder builder = new StringBuilder();
        for (String part : cleaned.split("[,，;；]")) {
            String trimmed = part.trim();
            if (trimmed.isEmpty()) {
                continue;
            }
            if (builder.length() > 0) {
                builder.append(',');
            }
            builder.append(trimmed);
        }
        if (builder.length() == 0) {
            return null;
        }
        return builder.toString();
    }
}
