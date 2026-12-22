package com.example.rag.service;

import java.util.UUID;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

import com.example.rag.common.Codes;
import com.example.rag.dto.IngestResponse;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.scheduling.annotation.Async;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** 异步入库执行器：任务输入持久化，领取使用租约，失败由任务状态和批次补偿共同收敛。 */
@Service
public class IngestJobRunner {

    private static final long LEASE_SECONDS = 180;

    private final IngestJobStore jobStore;
    private final IngestService ingestService;
    private final CodeIngestService codeIngestService;
    private final NotificationService notificationService;
    private final Executor ingestExecutor;
    private final String workerId = UUID.randomUUID().toString();
    private final ScheduledExecutorService leaseScheduler = Executors.newSingleThreadScheduledExecutor(runnable -> {
        Thread thread = new Thread(runnable, "ingest-lease-renew");
        thread.setDaemon(true);
        return thread;
    });

    public IngestJobRunner(IngestJobStore jobStore, IngestService ingestService, CodeIngestService codeIngestService,
                           NotificationService notificationService,
                           @Qualifier("ingestExecutor") Executor ingestExecutor) {
        this.jobStore = jobStore;
        this.ingestService = ingestService;
        this.codeIngestService = codeIngestService;
        this.notificationService = notificationService;
        this.ingestExecutor = ingestExecutor;
    }

    /** 新任务和恢复任务都只传 jobId，后台从数据库读取输入，进程重启后仍可接管。 */
    @Async("ingestExecutor")
    public void run(UUID jobId) {
        runInternal(jobId);
    }

    private void runInternal(UUID jobId) {
        IngestJobStore.JobInput input = jobStore.loadInput(jobId).orElse(null);
        if (input == null) {
            jobStore.updateStatus(jobId, "FAILED", null, "任务输入不存在，无法恢复");
            return;
        }
        String leaseToken = workerId + "-" + UUID.randomUUID();
        if (!jobStore.claim(jobId, leaseToken, LEASE_SECONDS)) {
            return;
        }
        ScheduledFuture<?> renewal = leaseScheduler.scheduleAtFixedRate(
                () -> jobStore.renewLease(jobId, leaseToken, LEASE_SECONDS),
                LEASE_SECONDS / 3, LEASE_SECONDS / 3, TimeUnit.SECONDS);
        try {
            execute(jobId, input.bytes(), input.source(), input.javaFile(), input.visibility(), input.targetStatus(),
                    leaseToken);
        } finally {
            renewal.cancel(false);
        }
    }

    /** 保留给现有同步单元测试和内部调用的执行入口；生产任务走上面的持久化入口。 */
    public void run(UUID jobId, byte[] bytes, String fileName, boolean isJava,
                    String visibility, String status) {
        execute(jobId, bytes, fileName, isJava, visibility, status, null);
    }

    /** 定期接管队列中的 PENDING 和租约已过期的 RUNNING 任务。 */
    @Scheduled(fixedDelay = 30_000L, initialDelay = 30_000L)
    public void recoverPendingJobs() {
        for (UUID jobId : jobStore.findRecoverable()) {
            try {
                ingestExecutor.execute(() -> runInternal(jobId));
            } catch (RuntimeException error) {
                // 线程池暂时满时保留任务状态，下一轮恢复扫描继续接管
            }
        }
    }

    private void execute(UUID jobId, byte[] bytes, String fileName, boolean isJava,
                         String visibility, String status, String leaseToken) {
        try {
            IngestResponse response = isJava
                    ? codeIngestService.ingestJavaBytes(bytes, fileName, visibility, status)
                    : ingestService.ingestBytes(bytes, fileName, visibility, status);
            updateJobStatus(jobId, "DONE", response.getChunks(), null, leaseToken);
            if (Codes.DOC_PENDING.equals(status)) {
                notificationService.notifyPendingApproval(fileName, visibility);
            }
        } catch (ResponseStatusException e) {
            updateJobStatus(jobId, "FAILED", null, e.getReason(), leaseToken);
        } catch (Exception e) {
            updateJobStatus(jobId, "FAILED", null, "入库失败：" + e.getMessage(), leaseToken);
        }
    }

    private void updateJobStatus(UUID jobId, String status, Integer chunks, String error, String leaseToken) {
        if (leaseToken == null) {
            jobStore.updateStatus(jobId, status, chunks, error);
            return;
        }
        jobStore.updateStatus(jobId, status, chunks, error, leaseToken);
    }

    @PreDestroy
    public void shutdownLeaseScheduler() {
        leaseScheduler.shutdownNow();
    }
}
