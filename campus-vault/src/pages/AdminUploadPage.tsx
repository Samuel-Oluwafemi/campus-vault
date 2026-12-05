import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Navigate, useOutletContext } from 'react-router-dom';
import { z } from 'zod';
import { apiRequest, ApiRequestError } from '@/services/apiClient';
import type { StudentOutletContext } from '@/components/layout/StudentLayout';
import { MAX_ADMIN_RESOURCE_FILE_SIZE } from '@/utils/constants';

const uploadIntentSchema = z.object({
  id: z.string(),
  title: z.string(),
  storageKey: z.string(),
  uploadUrl: z.string().url(),
  approvalStatus: z.literal('approved'),
});

const adminResourcePageSchema = z.object({
  items: z.array(z.object({
    id: z.string(),
    title: z.string(),
    description: z.string(),
    courseId: z.string(),
    level: z.number(),
    semester: z.string(),
    academicSessionId: z.string(),
    resourceType: z.string(),
    fileName: z.string(),
    storageKey: z.string(),
    fileType: z.string(),
    fileSize: z.number(),
    createdAt: z.string(),
  })),
  nextCursor: z.string().nullable(),
});

const deleteResourceResponseSchema = z.object({
  id: z.string(),
  deleted: z.literal(true),
});

const updateResourceResponseSchema = z.object({
  id: z.string(),
  storageKey: z.string(),
  updated: z.literal(true),
});

type AdminResource = z.infer<typeof adminResourcePageSchema>['items'][number];
type ResourceEditDraft = Pick<AdminResource, 'title' | 'description' | 'courseId'>;

const resourceFileTypes = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
} as const;

function getResourceFileType(file: File): string | null {
  const extension = file.name.toLowerCase().split('.').pop() as keyof typeof resourceFileTypes | undefined;
  const fileType = extension ? resourceFileTypes[extension] : undefined;
  return fileType && (!file.type || file.type === fileType) ? fileType : null;
}

function formatFileSize(fileSize: number): string {
  return fileSize >= 1024 * 1024
    ? `${(fileSize / (1024 * 1024)).toFixed(2)} MB`
    : `${(fileSize / 1024).toFixed(0)} KB`;
}

export default function AdminUploadPage() {
  const { profile } = useOutletContext<StudentOutletContext>();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [uploadStatus, setUploadStatus] = useState('');
  const [resources, setResources] = useState<AdminResource[]>([]);
  const [resourcesLoading, setResourcesLoading] = useState(true);
  const [resourcesError, setResourcesError] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deleteSuccess, setDeleteSuccess] = useState('');
  const [deletingId, setDeletingId] = useState('');
  const [savingId, setSavingId] = useState('');
  const [editingId, setEditingId] = useState('');
  const [editDraft, setEditDraft] = useState<ResourceEditDraft | null>(null);
  const [editingGroup, setEditingGroup] = useState('');
  const [groupDraft, setGroupDraft] = useState('');
  const [groupAction, setGroupAction] = useState('');
  const [resourceActionError, setResourceActionError] = useState('');
  const [resourceActionSuccess, setResourceActionSuccess] = useState('');

  const resourceGroups = useMemo(() => {
    const groups = new Map<string, AdminResource[]>();
    for (const resource of resources) {
      const key = resource.courseId.trim() || 'Unassigned';
      groups.set(key, [...(groups.get(key) ?? []), resource]);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [resources]);

  const loadResources = useCallback(async (signal?: AbortSignal) => {
    setResourcesLoading(true);
    setResourcesError('');
    try {
      const page = await apiRequest('/resources', adminResourcePageSchema, { signal });
      if (!signal?.aborted) setResources(page.items);
    } catch (loadError) {
      if (!signal?.aborted) {
        setResourcesError(loadError instanceof ApiRequestError
          ? loadError.message
          : 'Published resources could not be loaded.');
      }
    } finally {
      if (!signal?.aborted) setResourcesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (profile.role !== 'admin') return;
    const controller = new AbortController();
    void loadResources(controller.signal);
    return () => controller.abort();
  }, [loadResources, profile.role]);

  if (profile.role !== 'admin') return <Navigate to="/dashboard" replace />;

  async function deleteResources(targets: AdminResource[], label: string) {
    if (!targets.length || !window.confirm(`Permanently delete ${targets.length} material${targets.length === 1 ? '' : 's'} from "${label}"? This removes the files from storage and the library.`)) {
      return;
    }
    setDeleteError('');
    setDeleteSuccess('');
    const deletedIds = new Set<string>();
    const failures: string[] = [];
    for (const resource of targets) {
      setDeletingId(resource.id);
      try {
        await apiRequest(
          `/admin/resources/${encodeURIComponent(resource.id)}`,
          deleteResourceResponseSchema,
          { method: 'DELETE' },
        );
        deletedIds.add(resource.id);
      } catch (deleteFailure) {
        const message = deleteFailure instanceof ApiRequestError
          ? deleteFailure.message
          : 'The resource could not be deleted.';
        failures.push(`${resource.fileName}: ${message}`);
      }
    }
    setResources((current) => current.filter((item) => !deletedIds.has(item.id)));
    setDeletingId('');
    if (failures.length) {
      setDeleteError(`Deleted ${deletedIds.size} of ${targets.length}. ${failures.join(' ')}`);
      return;
    }
    setDeleteSuccess(`Deleted ${targets.length} material${targets.length === 1 ? '' : 's'} from "${label}".`);
  }

  async function updateResourceMetadata(resource: AdminResource, draft: ResourceEditDraft) {
    const result = await apiRequest(
      `/admin/resources/${encodeURIComponent(resource.id)}`,
      updateResourceResponseSchema,
      {
        method: 'PATCH',
        body: {
          title: draft.title,
          description: draft.description,
          courseId: draft.courseId,
          level: resource.level,
          semester: resource.semester,
          academicSessionId: resource.academicSessionId,
          resourceType: resource.resourceType,
        },
      },
    );
    return { ...resource, ...draft, id: result.id, storageKey: result.storageKey };
  }

  async function saveResource(resource: AdminResource) {
    if (!editDraft) return;
    setResourceActionError('');
    setResourceActionSuccess('');
    setSavingId(resource.id);
    try {
      const updated = await updateResourceMetadata(resource, editDraft);
      setResources((current) => current.map((item) => item.id === resource.id ? updated : item));
      setEditingId('');
      setEditDraft(null);
      setResourceActionSuccess(`Updated "${resource.fileName}".`);
    } catch (saveFailure) {
      setResourceActionError(saveFailure instanceof ApiRequestError
        ? saveFailure.message
        : 'The resource could not be updated.');
    } finally {
      setSavingId('');
    }
  }

  async function renameGroup(courseId: string, groupResources: AdminResource[]) {
    const newCourseId = groupDraft.trim();
    if (!newCourseId || newCourseId === courseId) {
      setEditingGroup('');
      return;
    }
    setResourceActionError('');
    setResourceActionSuccess('');
    setGroupAction(courseId);
    const updatedResources = new Map<string, AdminResource>();
    const failures: string[] = [];
    for (const resource of groupResources) {
      try {
        updatedResources.set(
          resource.id,
          await updateResourceMetadata(resource, { ...resource, courseId: newCourseId }),
        );
      } catch (updateFailure) {
        failures.push(updateFailure instanceof ApiRequestError
          ? `${resource.fileName}: ${updateFailure.message}`
          : `${resource.fileName}: update failed.`);
      }
    }
    setResources((current) => current.map((resource) => updatedResources.get(resource.id) ?? resource));
    setGroupAction('');
    setEditingGroup('');
    if (failures.length) {
      setResourceActionError(`Renamed ${updatedResources.size} of ${groupResources.length} materials. ${failures.join(' ')}`);
    } else {
      setResourceActionSuccess(`Renamed "${courseId}" to "${newCourseId}".`);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');
    const form = event.currentTarget;
    const formData = new FormData(form);
    const files = formData.getAll('files').filter((value): value is File => value instanceof File && value.size > 0);
    if (!files.length) {
      setError('Choose a PDF or image file to upload.');
      return;
    }
    if (files.length > 15) {
      setError('Choose no more than 15 images at a time.');
      return;
    }
    const preparedFiles = files.flatMap((file) => {
      const fileType = getResourceFileType(file);
      return fileType ? [{ file, fileType }] : [];
    });
    if (preparedFiles.length !== files.length) {
      setError('Use PDF, JPEG, PNG, or WebP files with matching file extensions.');
      return;
    }
    if (files.length > 1 && preparedFiles.some(({ fileType }) => fileType === 'application/pdf')) {
      setError('Upload one PDF at a time. You can select up to 15 images together.');
      return;
    }
    if (preparedFiles.some(({ file }) => file.size > MAX_ADMIN_RESOURCE_FILE_SIZE)) {
      setError('Each file must be 50 MB or smaller.');
      return;
    }
    setSubmitting(true);
    setUploadStatus(`Preparing ${preparedFiles.length} file${preparedFiles.length === 1 ? '' : 's'}…`);
    const baseTitle = String(formData.get('title') ?? '');
    const description = String(formData.get('description') ?? '');
    const courseId = String(formData.get('courseId') ?? '');
    const level = Number(formData.get('level'));
    const semester = String(formData.get('semester') ?? '');
    const academicSessionId = String(formData.get('academicSessionId') ?? '');
    const resourceType = String(formData.get('resourceType') ?? '');
    const failures: string[] = [];
    let completed = 0;
    let uploaded = 0;
    let nextIndex = 0;

    async function uploadFile(file: File, fileType: string) {
      const title = preparedFiles.length === 1
        ? baseTitle
        : `${baseTitle} - ${file.name}`.slice(0, 120);
      const uploadIntent = await apiRequest('/admin/resources/upload-intent', uploadIntentSchema, {
        method: 'POST',
        body: {
          title,
          description,
          courseId,
          level,
          semester,
          academicSessionId,
          resourceType,
          fileName: file.name,
          fileSize: file.size,
          fileType,
        },
      });

      try {
        const uploadResponse = await fetch(uploadIntent.uploadUrl, {
          method: 'PUT',
          headers: {
            'Content-Type': fileType,
            'x-upsert': 'false',
          },
          body: file,
        });
        if (!uploadResponse.ok) {
          const message = uploadResponse.status === 413
            ? 'Supabase Storage rejected the file size. Its global and bucket limits must allow 50 MB.'
            : 'Supabase Storage could not accept this file. Retry the upload.';
          throw new ApiRequestError(message, 'STORAGE_UPLOAD_FAILED', uploadResponse.status);
        }
      } catch (uploadFailure) {
        try {
          await apiRequest(
            `/admin/resources/${encodeURIComponent(uploadIntent.id)}`,
            deleteResourceResponseSchema,
            { method: 'DELETE' },
          );
        } catch (cleanupFailure) {
          const cleanupMessage = cleanupFailure instanceof ApiRequestError
            ? cleanupFailure.message
            : 'The incomplete resource record could not be removed.';
          const uploadMessage = uploadFailure instanceof Error
            ? uploadFailure.message
            : 'The file upload failed.';
          throw new ApiRequestError(
            `${uploadMessage} Cleanup also failed: ${cleanupMessage}`,
            'UPLOAD_CLEANUP_FAILED',
            503,
          );
        }
        throw uploadFailure;
      }
    }

    async function uploadWorker() {
      while (nextIndex < preparedFiles.length) {
        const index = nextIndex++;
        const { file, fileType } = preparedFiles[index];
        setUploadStatus(`Uploading files: ${completed} of ${preparedFiles.length} processed. Uploading "${file.name}".`);
        try {
          await uploadFile(file, fileType);
          uploaded += 1;
        } catch (uploadFailure) {
          const message = uploadFailure instanceof ApiRequestError
            ? uploadFailure.message
            : 'The resource could not be uploaded.';
          failures.push(`${file.name}: ${message}`);
        } finally {
          completed += 1;
          setUploadStatus(`Uploading files: ${completed} of ${preparedFiles.length} processed.`);
        }
      }
    }

    try {
      await Promise.all(
        Array.from({ length: Math.min(3, preparedFiles.length) }, () => uploadWorker()),
      );
      form.reset();
      await loadResources();
      if (failures.length) {
        if (uploaded) setSuccess(`Published ${uploaded} of ${preparedFiles.length} files.`);
        setError(`Select and retry the files that failed: ${failures.join(' ')}`);
      } else {
        setSuccess(`Published ${uploaded} file${uploaded === 1 ? '' : 's'} to the library.`);
      }
    } finally {
      setUploadStatus('');
      setSubmitting(false);
    }
  }

  return (
    <div className="admin-library-panel">
      <section className="feature-status-card admin-upload-card" aria-label="Admin resource upload form">
        <div>
          <p className="eyebrow">UPLOAD AND PUBLISH</p>
          <h2>Publish a resource</h2>
          <p>Upload PDFs or image-based notes directly to the approved library.</p>
        </div>
        <form className="submission-form" onSubmit={submit}>
          <label>Resource title<input name="title" required minLength={3} maxLength={120} /></label>
          <label>Description<textarea name="description" maxLength={500} rows={4} /></label>
          <div className="filter-grid">
            <label>Course code<input name="courseId" required placeholder="e.g. GLY 305" /></label>
            <label>Level<select name="level" required><option value="100">100</option><option value="200">200</option><option value="300">300</option><option value="400">400</option><option value="500">500</option></select></label>
            <label>Semester<select name="semester" required><option value="first">First</option><option value="second">Second</option></select></label>
            <label>Academic session<input name="academicSessionId" required placeholder="e.g. 2025/2026" /></label>
            <label>Resource type<select name="resourceType" required><option value="lecture-note">Lecture note</option><option value="past-question">Past question</option><option value="test-question">Test question</option><option value="handout">Handout</option><option value="study-material">Study material</option><option value="other">Other</option></select></label>
          </div>
          <label>
            PDF or image files (50 MB maximum per file)
            <input
              name="files"
              type="file"
              accept="application/pdf,.pdf,image/jpeg,.jpg,.jpeg,image/png,.png,image/webp,.webp"
              multiple
              required
            />
          </label>
          <p>Upload one PDF or select up to 15 images together. Each image becomes a separate resource in the same course group.</p>
          <p>The current Supabase plan supports files up to 50 MB each.</p>
          {error && <p className="catalog-error" role="alert">{error}</p>}
          {success && <p className="catalog-message" role="status">{success}</p>}
          {uploadStatus && <p className="catalog-message" role="status">{uploadStatus}</p>}
          <button className="button button-primary" type="submit" disabled={submitting}>{submitting ? 'Uploading…' : 'Upload and publish'}</button>
        </form>
      </section>
      <section className="feature-status-card admin-resource-management" aria-labelledby="admin-resource-list-heading">
        <div className="admin-resource-management__heading">
          <div>
            <p className="eyebrow">LIBRARY MANAGEMENT</p>
            <h2 id="admin-resource-list-heading">Published resources</h2>
          </div>
          <button
            className="button button-secondary"
            type="button"
            onClick={() => void loadResources()}
            disabled={resourcesLoading || Boolean(deletingId)}
          >
            Refresh list
          </button>
        </div>
        <p>Rename course groups, move individual materials to another group, or permanently delete a material or its whole group.</p>
        {resourcesError && <p className="catalog-error" role="alert">{resourcesError}</p>}
        {deleteError && <p className="catalog-error" role="alert">{deleteError}</p>}
        {deleteSuccess && <p className="catalog-message" role="status">{deleteSuccess}</p>}
        {resourceActionError && <p className="catalog-error" role="alert">{resourceActionError}</p>}
        {resourceActionSuccess && <p className="catalog-message" role="status">{resourceActionSuccess}</p>}
        {resourcesLoading ? (
          <p className="catalog-message" role="status">Loading published resources…</p>
        ) : resources.length ? (
          <div className="admin-resource-groups">
            {resourceGroups.map(([courseId, groupResources]) => (
              <section className="admin-resource-group" key={courseId}>
                <div className="admin-resource-group__heading">
                  <div>
                    <h3>{courseId}</h3>
                    <span>{groupResources.length} material{groupResources.length === 1 ? '' : 's'}</span>
                  </div>
                  <div className="admin-resource-group__actions">
                    <button
                      className="button button-secondary"
                      type="button"
                      onClick={() => {
                        setEditingGroup(courseId);
                        setGroupDraft(courseId);
                      }}
                      disabled={Boolean(deletingId || groupAction)}
                    >
                      Rename group
                    </button>
                    <button
                      className="button button-danger"
                      type="button"
                      onClick={() => void deleteResources(groupResources, courseId)}
                      disabled={Boolean(deletingId || groupAction)}
                    >
                      {deletingId && groupResources.some((resource) => resource.id === deletingId) ? 'Deleting…' : 'Delete group'}
                    </button>
                  </div>
                </div>
                {editingGroup === courseId && (
                  <form
                    className="admin-resource-edit-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void renameGroup(courseId, groupResources);
                    }}
                  >
                    <label>
                      New group name
                      <input
                        value={groupDraft}
                        onChange={(event) => setGroupDraft(event.target.value)}
                        maxLength={80}
                        required
                      />
                    </label>
                    <div className="admin-resource-group__actions">
                      <button className="button button-primary" type="submit" disabled={Boolean(groupAction)}>
                        {groupAction === courseId ? 'Saving…' : 'Save group name'}
                      </button>
                      <button className="button button-secondary" type="button" onClick={() => setEditingGroup('')}>
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
                <ul className="admin-resource-list">
                  {groupResources.map((resource) => {
                    const createdAt = new Date(resource.createdAt);
                    return (
                      <li className="admin-resource-item" key={resource.id}>
                        <div className="admin-resource-item__details">
                          <strong>{resource.title}</strong>
                          <span>{resource.fileName} · {formatFileSize(resource.fileSize)}</span>
                          <span>{resource.level} level · {resource.resourceType}</span>
                          <time dateTime={resource.createdAt}>
                            {Number.isNaN(createdAt.getTime()) ? 'Upload date unavailable' : `Uploaded ${createdAt.toLocaleString()}`}
                          </time>
                        </div>
                        <div className="admin-resource-group__actions">
                          <button
                            className="button button-secondary"
                            type="button"
                            onClick={() => {
                              setEditingId(resource.id);
                              setEditDraft({
                                title: resource.title,
                                description: resource.description,
                                courseId: resource.courseId,
                              });
                            }}
                            disabled={Boolean(deletingId || savingId || groupAction)}
                          >
                            Edit
                          </button>
                          <button
                            className="button button-danger"
                            type="button"
                            onClick={() => void deleteResources([resource], resource.title)}
                            disabled={Boolean(deletingId || savingId || groupAction)}
                            aria-label={`Delete ${resource.title}`}
                          >
                            {deletingId === resource.id ? 'Deleting…' : 'Delete'}
                          </button>
                        </div>
                        {editingId === resource.id && editDraft && (
                          <form
                            className="admin-resource-edit-form"
                            onSubmit={(event) => {
                              event.preventDefault();
                              void saveResource(resource);
                            }}
                          >
                            <label>
                              Resource title
                              <input
                                value={editDraft.title}
                                onChange={(event) => setEditDraft({ ...editDraft, title: event.target.value })}
                                minLength={3}
                                maxLength={120}
                                required
                              />
                            </label>
                            <label>
                              Description
                              <textarea
                                value={editDraft.description}
                                onChange={(event) => setEditDraft({ ...editDraft, description: event.target.value })}
                                maxLength={500}
                                rows={2}
                              />
                            </label>
                            <label>
                              Course/group name
                              <input
                                value={editDraft.courseId}
                                onChange={(event) => setEditDraft({ ...editDraft, courseId: event.target.value })}
                                maxLength={80}
                                required
                              />
                            </label>
                            <div className="admin-resource-group__actions">
                              <button className="button button-primary" type="submit" disabled={savingId === resource.id}>
                                {savingId === resource.id ? 'Saving…' : 'Save changes'}
                              </button>
                              <button
                                className="button button-secondary"
                                type="button"
                                onClick={() => {
                                  setEditingId('');
                                  setEditDraft(null);
                                }}
                              >
                                Cancel
                              </button>
                            </div>
                          </form>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <p className="catalog-message">No published resources found.</p>
        )}
      </section>
    </div>
  );
}
