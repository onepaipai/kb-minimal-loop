package com.example.rag.controller;

import java.io.IOException;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;

import com.example.rag.common.Codes;
import com.example.rag.common.RequestValidation;
import com.example.rag.common.Visibility;
import com.example.rag.dto.AskRequest;
import com.example.rag.dto.AskResponse;
import com.example.rag.dto.ReferenceHit;
import com.example.rag.service.AuditService;
import com.example.rag.security.DepartmentScope;
import com.example.rag.service.RagService;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** 检索问答接口：整段回答与流式回答。 */
@RestController
@RequestMapping("/api")
public class AskController {

    /** SSE 超时 120 秒，长回答不被默认 30 秒掐断。 */
    private static final long SSE_TIMEOUT_MILLIS = 120_000L;
    private static final String EVENT_SOURCES = "sources";
    private static final String EVENT_TOKEN = "token";
    private static final String EVENT_FEEDBACK = "feedback";
    private static final String EVENT_DONE = "done";

    private final RagService ragService;
    private final AuditService auditService;
    private final Executor streamExecutor;

    public AskController(RagService ragService, AuditService auditService,
                         @Qualifier("streamExecutor") Executor streamExecutor) {
        this.ragService = ragService;
        this.auditService = auditService;
        this.streamExecutor = streamExecutor;
    }

    /** 基于知识库检索结果回答问题。入参越界一律 400。 */
    @PostMapping("/ask")
    public AskResponse ask(@RequestBody AskRequest request) {
        validateAskRequest(request);
        RagService.AskScope scope = DepartmentScope.askScope(DepartmentScope.currentUser(), request.getDepartment());
        auditService.record(scope.username(), Codes.AUDIT_ASK, request.getSessionId(), request.getQuestion());
        return ragService.ask(request, scope);
    }

    /** 流式问答：与 /api/ask 同一套检索与校验，答案逐 token 以 SSE 推送。 */
    @PostMapping(value = "/ask-stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter askStream(@RequestBody AskRequest request) {
        validateAskRequest(request);
        RagService.AskScope scope = DepartmentScope.askScope(DepartmentScope.currentUser(), request.getDepartment());
        auditService.record(scope.username(), Codes.AUDIT_ASK, request.getSessionId(), request.getQuestion());
        SseEmitter emitter = new SseEmitter(SSE_TIMEOUT_MILLIS);
        RagService.StreamCancellation cancellation = new RagService.StreamCancellation();
        CompletableFuture<Void> future = CompletableFuture.runAsync(
                () -> streamTo(request, scope, emitter, cancellation), streamExecutor);
        Runnable stop = () -> {
            cancellation.cancel();
            future.cancel(true);
        };
        emitter.onCompletion(stop);
        emitter.onTimeout(stop);
        emitter.onError(error -> stop.run());
        return emitter;
    }

    private void streamTo(AskRequest request, RagService.AskScope scope, SseEmitter emitter,
                          RagService.StreamCancellation cancellation) {
        try {
            ragService.askStream(request, scope, sseListener(emitter), cancellation);
        } catch (Exception e) {
            emitter.completeWithError(e);
        }
    }

    private RagService.StreamListener sseListener(SseEmitter emitter) {
        return new RagService.StreamListener() {
            @Override
            public void onSources(List<ReferenceHit> hits) {
                sendEvent(emitter, EVENT_SOURCES, hits);
            }

            @Override
            public void onToken(String token) {
                sendEvent(emitter, EVENT_TOKEN, token);
            }

            @Override
            public void onFinalAnswer(String answer) {
                sendEvent(emitter, "final", answer);
            }

            @Override
            public void onFeedbackToken(String token) {
                sendEvent(emitter, EVENT_FEEDBACK, token);
            }

            @Override
            public void onComplete() {
                if (sendEvent(emitter, EVENT_DONE, EVENT_DONE)) {
                    emitter.complete();
                }
            }

            @Override
            public void onError(Throwable error) {
                emitter.completeWithError(error);
            }
        };
    }

    private static boolean sendEvent(SseEmitter emitter, String name, Object data) {
        try {
            emitter.send(SseEmitter.event().name(name).data(data));
            return true;
        } catch (IOException e) {
            emitter.completeWithError(e);
            return false;
        }
    }

    /** /api/ask 与 /api/ask-stream 共用的入参校验，越界一律 400；部门代号在入口统一小写并校验，prepare() 直接用。 */
    private void validateAskRequest(AskRequest request) {
        RequestValidation.validateAsk(request);
        if (request.getDepartment() != null) {
            request.setDepartment(Visibility.normalize(request.getDepartment()));
        }
        normalizeSessionId(request);
        if (request.getMaxResults() != null && (request.getMaxResults() < 1 || request.getMaxResults() > 20)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "maxResults 仅允许 1-20");
        }
        if (request.getMinScore() != null && (request.getMinScore() < 0 || request.getMinScore() > 1)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "minScore 仅允许 0-1");
        }
    }

    /** sessionId 归一：去空格、纯空白视为没传、超长报 400（会话键与会话历史表都直接拿它当键）。 */
    private void normalizeSessionId(AskRequest request) {
        if (request.getSessionId() == null) {
            return;
        }
        String sessionId = request.getSessionId().trim();
        if (sessionId.isEmpty()) {
            request.setSessionId(null);
            return;
        }
        if (sessionId.length() > 100) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "sessionId 最长 100 字符");
        }
        request.setSessionId(sessionId);
    }
}
