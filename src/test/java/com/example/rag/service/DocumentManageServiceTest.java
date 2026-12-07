package com.example.rag.service;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 文档版本状态机：审批、回滚、发布、回收站删除与恢复的编排逻辑；仓储与块存储用 mock，不碰真实库。 */
@ExtendWith(MockitoExtension.class)
class DocumentManageServiceTest {

    @Mock
    private DocumentVersionRepository versionRepository;
    @Mock
    private ChunkStore chunkStore;
    @Mock
    private DocumentBlobService documentBlobService;

    @InjectMocks
    private DocumentManageService service;

    /** 构造一条版本记录快照。 */
    private static DocumentVersionRepository.VersionRow version(String source, int version, String status,
                                                               String lifecycleState, String prevStatus) {
        return new DocumentVersionRepository.VersionRow(source, version, "batch-" + version, "hash", "all",
                status, prevStatus, lifecycleState, 3);
    }

    @Test
    void setStatusApprovesCandidateAndSupersedesOldVersions() {
        when(versionRepository.findCandidateVersion("a.txt"))
                .thenReturn(version("a.txt", 2, "pending", "PENDING", null));
        when(chunkStore.updateStatus("a.txt", 2, "approved")).thenReturn(3);

        int chunks = service.setStatus("a.txt", "approved");

        assertEquals(3, chunks);
        verify(versionRepository).publishVersionState("a.txt", 2, "approved");
        verify(chunkStore).supersedeOtherVersions("a.txt", 2);
        verify(versionRepository).updateCurrentVersion("a.txt", 2);
    }

    @Test
    void setStatusWithoutAnyVersionChangesNothing() {
        when(versionRepository.findCandidateVersion("a.txt")).thenReturn(null);
        when(versionRepository.findCurrentVersion("a.txt")).thenReturn(null);

        int chunks = service.setStatus("a.txt", "approved");

        assertEquals(0, chunks);
        verify(chunkStore, never()).updateStatus("a.txt", 2, "approved");
    }

    @Test
    void rollbackRestoresTargetVersionAndSupersedesCurrent() {
        when(versionRepository.lockCurrentVersion("a.txt")).thenReturn(3);
        when(versionRepository.findVersion("a.txt", 2))
                .thenReturn(version("a.txt", 2, "superseded", "SUPERSEDED", "approved"));
        when(versionRepository.restoreVersion("a.txt", 2, "approved")).thenReturn(1);

        int restored = service.rollback("a.txt", 2);

        assertEquals(1, restored);
        verify(chunkStore).supersedeVersion("a.txt", 3);
        verify(chunkStore).restoreVersionStatus("a.txt", 2, "approved");
        verify(versionRepository).updateCurrentVersion("a.txt", 2);
    }

    @Test
    void rollbackKeepsPendingStatusOfUnapprovedVersion() {
        when(versionRepository.lockCurrentVersion("a.txt")).thenReturn(3);
        when(versionRepository.findVersion("a.txt", 2))
                .thenReturn(version("a.txt", 2, "superseded", "SUPERSEDED", "pending"));

        service.rollback("a.txt", 2);

        verify(chunkStore).restoreVersionStatus("a.txt", 2, "pending");
    }

    @Test
    void rollbackRejectsCurrentVersion() {
        when(versionRepository.lockCurrentVersion("a.txt")).thenReturn(3);

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> service.rollback("a.txt", 3));

        assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
    }

    @Test
    void rollbackRejectsMissingTargetVersion() {
        when(versionRepository.lockCurrentVersion("a.txt")).thenReturn(3);
        when(versionRepository.findVersion("a.txt", 2)).thenReturn(null);

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> service.rollback("a.txt", 2));

        assertEquals(HttpStatus.NOT_FOUND, error.getStatusCode());
    }

    @Test
    void rollbackRejectsVersionThatIsNotHistorical() {
        when(versionRepository.lockCurrentVersion("a.txt")).thenReturn(3);
        when(versionRepository.findVersion("a.txt", 2))
                .thenReturn(version("a.txt", 2, "approved", "CURRENT", null));

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> service.rollback("a.txt", 2));

        assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
    }

    @Test
    void publishVersionSetsTargetStatusThenSupersedesOld() {
        when(versionRepository.findVersionByBatch("a.txt", "batch-1"))
                .thenReturn(version("a.txt", 1, "pending", "PROCESSING", null));
        when(chunkStore.updateStatusByBatch("a.txt", "batch-1", "approved")).thenReturn(3);
        when(chunkStore.countByBatch("a.txt", "batch-1")).thenReturn(3);

        service.publishVersion("a.txt", "batch-1", "approved");

        verify(versionRepository).publishVersionState("a.txt", 1, "approved");
        verify(versionRepository).supersedeOtherVersions("a.txt", 1);
        verify(chunkStore).supersedeOtherVersions("a.txt", 1);
        verify(versionRepository).updateCurrentVersion("a.txt", 1);
    }

    @Test
    void publishVersionKeepsPendingVersionWithoutPublishing() {
        when(versionRepository.findVersionByBatch("a.txt", "batch-1"))
                .thenReturn(version("a.txt", 1, "pending", "PROCESSING", null));
        when(chunkStore.updateStatusByBatch("a.txt", "batch-1", "pending")).thenReturn(3);
        when(chunkStore.countByBatch("a.txt", "batch-1")).thenReturn(3);

        service.publishVersion("a.txt", "batch-1", "pending");

        verify(versionRepository).updateVersionState("a.txt", 1, "pending",
                DocumentVersionRepository.LIFECYCLE_PENDING);
        verify(versionRepository, never()).updateCurrentVersion("a.txt", 1);
    }

    @Test
    void publishVersionRejectsUnknownBatch() {
        when(versionRepository.findVersionByBatch("a.txt", "batch-x")).thenReturn(null);

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> service.publishVersion("a.txt", "batch-x", "approved"));

        assertEquals(HttpStatus.CONFLICT, error.getStatusCode());
    }

    @Test
    void publishVersionRejectsBatchWithoutChunks() {
        when(versionRepository.findVersionByBatch("a.txt", "batch-1"))
                .thenReturn(version("a.txt", 1, "pending", "PROCESSING", null));
        when(chunkStore.updateStatusByBatch("a.txt", "batch-1", "approved")).thenReturn(3);
        when(chunkStore.countByBatch("a.txt", "batch-1")).thenReturn(0);

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> service.publishVersion("a.txt", "batch-1", "approved"));

        assertEquals(HttpStatus.CONFLICT, error.getStatusCode());
    }

    @Test
    void deleteDocumentMovesSourceToTrashAndKeepsData() {
        when(chunkStore.countAllBySource("a.txt")).thenReturn(2);
        when(versionRepository.markDocumentDeleted("a.txt", "admin")).thenReturn(1);

        var response = service.deleteDocument("a.txt", "admin");

        assertTrue(response.isDeleted());
        assertEquals(2, response.getDeletedChunks());
        verify(versionRepository).markVersionsDeleted("a.txt");
        verify(chunkStore).markDeletedByVersions("a.txt");
    }

    @Test
    void deleteDocumentRejectsMissingDocument() {
        when(chunkStore.countAllBySource("a.txt")).thenReturn(0);
        when(versionRepository.markDocumentDeleted("a.txt", "admin")).thenReturn(0);
        when(versionRepository.isDeleted("a.txt")).thenReturn(false);

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> service.deleteDocument("a.txt", "admin"));

        assertEquals(HttpStatus.NOT_FOUND, error.getStatusCode());
    }

    @Test
    void deleteDocumentRejectsDocumentAlreadyInTrash() {
        when(chunkStore.countAllBySource("a.txt")).thenReturn(2);
        when(versionRepository.markDocumentDeleted("a.txt", "admin")).thenReturn(0);
        when(versionRepository.isDeleted("a.txt")).thenReturn(true);

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> service.deleteDocument("a.txt", "admin"));

        assertEquals(HttpStatus.CONFLICT, error.getStatusCode());
    }

    @Test
    void restoreDocumentRestoresPreviousStatus() {
        when(versionRepository.isDeleted("a.txt")).thenReturn(true);
        when(versionRepository.restoreVersions("a.txt")).thenReturn(1);

        int restored = service.restoreDocument("a.txt");

        assertEquals(1, restored);
        verify(chunkStore).restoreStatusFromVersions("a.txt");
        verify(versionRepository).clearDocumentDeleted("a.txt");
    }

    @Test
    void permanentlyDeleteRemovesChunksVersionsAndBlob() {
        when(versionRepository.isDeleted("a.txt")).thenReturn(true);
        when(chunkStore.countAllBySource("a.txt")).thenReturn(2);

        var response = service.permanentlyDeleteDocument("a.txt");

        assertEquals(2, response.getDeletedChunks());
        verify(chunkStore).deleteBySource("a.txt");
        verify(versionRepository).deleteVersionsBySource("a.txt");
        verify(versionRepository).deleteDocumentRow("a.txt");
        verify(documentBlobService).deleteBySource("a.txt");
    }

    @Test
    void purgeOldSupersededRemovesOldChunksAndVersionRows() {
        when(versionRepository.findSupersededVersionsToPurge(3))
                .thenReturn(List.of(new DocumentVersionRepository.VersionRef("a.txt", 1)));
        when(chunkStore.deleteByVersion("a.txt", 1)).thenReturn(2);

        int deleted = service.purgeOldSuperseded(3);

        assertEquals(2, deleted);
        verify(versionRepository).deleteVersion("a.txt", 1);
        verify(documentBlobService).purgeOld(3);
    }
}
