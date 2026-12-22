package com.example.rag.dto;

import java.util.UUID;

/** POST /api/feedback 入参：原问答 + 好评/差评 + 服务端反馈凭证或历史消息 ID。 */
public class FeedbackRequest {

    private String question;
    private String answer;
    private Boolean helpful;
    private String feedbackToken;
    private UUID messageId;

    public String getQuestion() {
        return question;
    }

    public void setQuestion(String question) {
        this.question = question;
    }

    public String getAnswer() {
        return answer;
    }

    public void setAnswer(String answer) {
        this.answer = answer;
    }

    public Boolean getHelpful() {
        return helpful;
    }

    public void setHelpful(Boolean helpful) {
        this.helpful = helpful;
    }

    public String getFeedbackToken() {
        return feedbackToken;
    }

    public void setFeedbackToken(String feedbackToken) {
        this.feedbackToken = feedbackToken;
    }

    public UUID getMessageId() {
        return messageId;
    }

    public void setMessageId(UUID messageId) {
        this.messageId = messageId;
    }
}
