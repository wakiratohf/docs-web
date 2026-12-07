import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ref, onValue, set, update } from 'firebase/database';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../lib/firebase';
import { useAuth } from '../auth/useAuth';
import { useToast } from './ToastContext';
import {
  getFolderDescendantIds,
  getSharedAncestors,
  isValidMoveFolder,
} from '../lib/folderTree';
import { isPublicEditableType } from '../lib/publicEdit';
import type {
  DocItem,
  DocumentType,
  Folder,
  FolderViewType,
  SkillItem,
  SkillPrompt,
  StickyColor,
} from '../types';

type DocUpdates = Partial<
  Pick<DocItem, 'title' | 'content' | 'type' | 'author' | 'driveOwned'>
>;

/** Các trường được phép truyền vào addSkill khi tạo một skill mới. */
type NewSkill = {
  folderId: string;
  title: string;
  description: string;
  content: string;
  icon?: string;
  tags?: string[];
  author?: string;
  prompts?: SkillPrompt[];
  fileId: string;
  fileName?: string;
  fileSize?: number;
  driveOwned?: boolean;
};

/** Các trường được phép sửa của một skill. */
type SkillUpdates = Partial<
  Pick<
    SkillItem,
    | 'title'
    | 'description'
    | 'content'
    | 'icon'
    | 'tags'
    | 'author'
    | 'prompts'
    | 'fileId'
    | 'fileName'
    | 'fileSize'
    | 'driveOwned'
  >
>;

/**
 * Một việc XÓA trên Drive đang chờ đồng bộ. Vì khi xóa record bên web thì chỗ gắn
 * cờ biến mất, ta đẩy việc xóa Drive tương ứng vào hàng đợi
 * users/{uid}/driveSyncQueue để banner xử lý sau (khi có token).
 *
 *  - kind='deleteFolder': xóa cả một folder Drive (driveFolderId) — kéo theo file
 *    con do app tạo. Dùng khi xóa folder web (gồm folder skill có file nén).
 *  - kind='deleteFile'  : xóa một file Drive lẻ (fileId) — dùng khi xóa một skill
 *    có file nén do app upload.
 */
export interface DriveDeleteTask {
  id: string;
  kind: 'deleteFolder' | 'deleteFile';
  /** kind='deleteFolder': folder Drive cần xóa. */
  driveFolderId?: string;
  /** kind='deleteFile': file Drive lẻ cần xóa (vd: file nén của skill). */
  fileId?: string;
  /** fileId các PDF do app tạo nằm trong folder — dự phòng nếu cần xóa từng file. */
  fileIds?: string[];
  /** Tên folder/skill để log & hiển thị. */
  folderName: string;
  createdAt: string;
}

/**
 * Trả về folder nếu folderId đó tồn tại VÀ đang được chia sẻ công khai;
 * ngược lại trả về undefined. Dùng để biết có cần đồng bộ bản sao
 * shared/f/{id}/documents/{docId} hay không.
 */
function findSharedFolder(
  folders: Folder[],
  folderId?: string,
): Folder | undefined {
  if (!folderId) return undefined;
  const f = folders.find((x) => x.id === folderId);
  return f?.isShared ? f : undefined;
}

interface DocumentsState {
  documents: DocItem[];
  folders: Folder[];
  /** Các skill AI (folder có viewType='skill'). Xem SkillItem. */
  skills: SkillItem[];
  loading: boolean;
  addDocument: (type: DocumentType, title?: string, folderId?: string) => DocItem | null;
  /** Tạo nhiều tài liệu cùng lúc (dùng cho tải lên hàng loạt) trong một lần ghi. */
  addDocuments: (
    items: { type: DocumentType; title: string; content: string; author?: string }[],
    folderId?: string,
  ) => DocItem[];
  updateDocument: (id: string, updates: DocUpdates) => void;
  deleteDocument: (id: string) => void;
  toggleShareDocument: (id: string) => void;
  /** Bật/tắt chế độ cho phép người khác chỉnh sửa tài liệu không cần đăng nhập. */
  togglePublicEditDocument: (id: string) => void;
  /** Đặt màu sticky cho tài liệu (không đụng updatedAt — chỉ là trang trí). */
  setDocumentColor: (id: string, color: StickyColor) => void;
  addFolder: (name?: string, viewType?: FolderViewType, parentId?: string) => Folder | null;
  renameFolder: (id: string, name: string) => void;
  moveFolder: (id: string, targetParentId: string | undefined) => void;
  deleteFolder: (id: string) => void;
  toggleShareFolder: (id: string) => void;
  /** Đổi kiểu hiển thị tài liệu trong folder (list ↔ sticky). */
  setFolderViewType: (id: string, viewType: FolderViewType) => void;
  /** Bật/tắt ghim folder (ưu tiên hiển thị trên cùng) */
  togglePinFolder: (id: string) => void;
  /** Bật/tắt ghim một ghi chú (sticky note) — ưu tiên hiển thị lên đầu trong folder */
  togglePinDocument: (id: string) => void;
  /** folderId = undefined ⇒ đưa tài liệu ra ngoài (không folder) */
  moveDocument: (id: string, folderId: string | undefined) => void;
  // --- Skill AI (folder viewType='skill') ---
  /** Tạo một skill mới trong folder skill (kèm file nén đã upload/dán-link). */
  addSkill: (fields: NewSkill) => SkillItem | null;
  /** Sửa metadata/nội dung/file của một skill. */
  updateSkill: (id: string, updates: SkillUpdates) => void;
  /** Xóa skill (+ bản công khai + đẩy việc xóa file nén Drive vào hàng đợi). */
  deleteSkill: (id: string) => void;
  /** Bật/tắt chia sẻ công khai một skill (shared/skill/{id}). */
  toggleShareSkill: (id: string) => void;
  // --- Đồng bộ folder Google Drive (deferred) ---
  /** Hàng đợi việc XÓA folder Drive đang chờ (đọc từ users/{uid}/driveSyncQueue). */
  driveSyncQueue: DriveDeleteTask[];
  /** Lưu id folder Drive tương ứng cho một folder web (ánh xạ mirror). */
  setFolderDriveId: (folderId: string, driveFolderId: string) => void;
  /** Đánh dấu PDF do app tạo (true) hay dán-link (false) — dùng cho migration probe. */
  setDocDriveOwned: (id: string, owned: boolean) => void;
  /** Xóa cờ drivePendingSync sau khi đã di chuyển file trên Drive xong. */
  clearDocPendingSync: (id: string) => void;
  /** Xóa cờ drivePendingRename sau khi đã đổi tên folder Drive xong. */
  clearFolderPendingRename: (id: string) => void;
  /** Xóa một việc khỏi hàng đợi sau khi đã xóa folder Drive xong. */
  removeDriveSyncTask: (taskId: string) => void;
}

const DocumentsContext = createContext<DocumentsState | null>(null);

export function DocumentsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const uid = user?.uid;
  // Tên mặc định gán cho author khi tạo tài liệu mới: ưu tiên tên hiển thị,
  // không có thì email. Người dùng vẫn sửa lại được trong hộp thoại note.
  const authorName = user?.displayName ?? user?.email ?? '';
  const { toastError, toastInfo } = useToast();

  const [documents, setDocuments] = useState<DocItem[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [driveSyncQueue, setDriveSyncQueue] = useState<DriveDeleteTask[]>([]);
  const [loading, setLoading] = useState(true);

  // Ghi dữ liệu lên Firebase. Trước đây lỗi mạng bị nuốt im lặng; giờ báo toast.
  // KHÔNG await (giữ mutator đồng bộ, không đổi chữ ký) — chỉ thêm nhánh .catch.
  // db! an toàn vì mọi mutator đã chặn `if (!db || !uid) return;` ở đầu.
  const commit = useCallback(
    (writes: Record<string, unknown>) => {
      update(ref(db!), writes).catch(() =>
        toastError('Lưu thất bại — kiểm tra kết nối mạng.'),
      );
    },
    [toastError],
  );
  const commitSet = useCallback(
    (path: string, value: unknown) => {
      set(ref(db!, path), value).catch(() =>
        toastError('Lưu thất bại — kiểm tra kết nối mạng.'),
      );
    },
    [toastError],
  );

  // Luôn giữ bản state mới nhất để các mutator đọc từ đây (KHÔNG đọc closure),
  // tránh lỗi "tạo hàng loạt chỉ lưu được item cuối".
  const stateRef = useRef<{
    documents: DocItem[];
    folders: Folder[];
    skills: SkillItem[];
  }>({
    documents: [],
    folders: [],
    skills: [],
  });
  stateRef.current.documents = documents;
  stateRef.current.folders = folders;
  stateRef.current.skills = skills;

  useEffect(() => {
    if (!db || !uid) {
      setDocuments([]);
      setFolders([]);
      setSkills([]);
      setDriveSyncQueue([]);
      setLoading(false);
      return;
    }
    setLoading(true);

    const docsRef = ref(db, `users/${uid}/documents`);
    const unsubDocs = onValue(docsRef, (snap) => {
      const val = snap.val() as Record<string, DocItem> | null;
      const list = val ? Object.values(val) : [];
      list.sort(
        (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt),
      );
      setDocuments(list);
      setLoading(false);
    });

    const foldersRef = ref(db, `users/${uid}/folders`);
    const unsubFolders = onValue(foldersRef, (snap) => {
      const val = snap.val() as Record<string, Folder> | null;
      const list = val ? Object.values(val) : [];
      // Folder được ghim luôn lên đầu; trong mỗi nhóm vẫn theo order rồi createdAt.
      list.sort(
        (a, b) =>
          Number(b.isPinned ?? false) - Number(a.isPinned ?? false) ||
          a.order - b.order ||
          a.createdAt.localeCompare(b.createdAt),
      );
      setFolders(list);
    });

    const skillsRef = ref(db, `users/${uid}/skills`);
    const unsubSkills = onValue(skillsRef, (snap) => {
      const val = snap.val() as Record<string, SkillItem> | null;
      const list = val ? Object.values(val) : [];
      list.sort(
        (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt),
      );
      setSkills(list);
    });

    const queueRef = ref(db, `users/${uid}/driveSyncQueue`);
    const unsubQueue = onValue(queueRef, (snap) => {
      const val = snap.val() as Record<string, DriveDeleteTask> | null;
      const list = val ? Object.values(val) : [];
      list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      setDriveSyncQueue(list);
    });

    return () => {
      unsubDocs();
      unsubFolders();
      unsubSkills();
      unsubQueue();
    };
  }, [uid]);

  // Danh sách id tài liệu đang bật chế độ cho phép khách sửa công khai.
  // Dùng chuỗi khóa ổn định để chỉ gắn/gỡ listener khi danh sách id thực sự đổi.
  const publicEditableDocKey = documents
    .filter(
      (d) =>
        d.allowPublicEdit &&
        isPublicEditableType(d.type) &&
        (d.isShared || getSharedAncestors(folders, d.folderId).length > 0),
    )
    .map((d) => d.id)
    .sort()
    .join(',');

  // Tự đồng bộ thay đổi do người khác (không đăng nhập) ghi lên shared/d/{id}/document
  // về bản riêng tư users/{uid}/documents/{id} và các folder tổ tiên đang chia sẻ.
  useEffect(() => {
    if (!db || !uid || !publicEditableDocKey) return;
    const ids = publicEditableDocKey.split(',');
    const unsubs = ids.map((docId) =>
      onValue(ref(db!, `shared/d/${docId}/document`), (snap) => {
        const remote = snap.val() as Partial<DocItem> | null;
        if (
          !remote ||
          typeof remote.content !== 'string' ||
          typeof remote.updatedAt !== 'string'
        ) {
          return;
        }
        const cur = stateRef.current.documents.find((d) => d.id === docId);
        if (!cur || !cur.allowPublicEdit) return;
        const remoteTs = Date.parse(remote.updatedAt);
        const localTs = Date.parse(cur.updatedAt);
        const isNewer =
          !Number.isNaN(remoteTs) && !Number.isNaN(localTs)
            ? remoteTs > localTs
            : remote.updatedAt > cur.updatedAt;
        if (!isNewer || remote.content === cur.content) return;

        const writes: Record<string, unknown> = {
          [`users/${uid}/documents/${docId}/content`]: remote.content,
          [`users/${uid}/documents/${docId}/updatedAt`]: remote.updatedAt,
        };
        const sharedAncestors = getSharedAncestors(stateRef.current.folders, cur.folderId);
        for (const sf of sharedAncestors) {
          writes[`shared/f/${sf.id}/documents/${docId}/content`] = remote.content;
          writes[`shared/f/${sf.id}/documents/${docId}/updatedAt`] = remote.updatedAt;
        }
        stateRef.current.documents = stateRef.current.documents.map((d) =>
          d.id === docId
            ? { ...d, content: remote.content!, updatedAt: remote.updatedAt! }
            : d,
        );
        commit(writes);
      }),
    );
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [uid, publicEditableDocKey, commit]);

  const addDocument = useCallback(
    (type: DocumentType, title?: string, folderId?: string): DocItem | null => {
      if (!db || !uid) return null;
      const cur = stateRef.current.documents;
      // order tính trong phạm vi cùng folder (General = không folder).
      const scope = cur.filter((d) => (d.folderId ?? '') === (folderId ?? ''));
      const sharedAncestors = getSharedAncestors(stateRef.current.folders, folderId);
      const isFolderShared = sharedAncestors.length > 0;
      const now = new Date().toISOString();
      const created: DocItem = {
        id: uuidv4(),
        type,
        title:
          title ??
          (type === 'note'
            ? 'New note'
            : type === 'html'
              ? 'New HTML'
              : 'New document'),
        content: '',
        createdAt: now,
        updatedAt: now,
        order: scope.length,
        ...(authorName ? { author: authorName } : {}),
        ...(folderId ? { folderId } : {}),
        ...(isFolderShared ? { isShared: true } : {}),
      };
      const writes: Record<string, unknown> = {
        [`users/${uid}/documents/${created.id}`]: created,
      };
      // Tạo trong folder đang chia sẻ (hoặc có tổ tiên chia sẻ) ⇒ thêm luôn vào bản công khai (cả shared/d và shared/f).
      if (isFolderShared) {
        writes[`shared/d/${created.id}`] = { document: created, ownerId: uid };
      }
      for (const sf of sharedAncestors) {
        writes[`shared/f/${sf.id}/documents/${created.id}`] = created;
      }
      stateRef.current.documents = [...cur, created];
      commit(writes);
      return created;
    },
    [uid, authorName, commit],
  );

  const addDocuments = useCallback(
    (
      items: { type: DocumentType; title: string; content: string; author?: string }[],
      folderId?: string,
    ): DocItem[] => {
      if (!db || !uid || items.length === 0) return [];
      const cur = stateRef.current.documents;
      // order tính trong phạm vi cùng folder; mỗi item nối tiếp nhau từ cuối.
      const scope = cur.filter((d) => (d.folderId ?? '') === (folderId ?? ''));
      const sharedAncestors = getSharedAncestors(stateRef.current.folders, folderId);
      const isFolderShared = sharedAncestors.length > 0;
      const now = new Date().toISOString();
      const created: DocItem[] = [];
      // Gom toàn bộ đường dẫn rồi ghi MỘT lần (multi-path update, nguyên tử).
      const writes: Record<string, unknown> = {};
      items.forEach((it, i) => {
        // author do nơi gọi truyền vào (vd: hộp thoại tạo nhanh đã cho sửa);
        // không có thì lấy người đang đăng nhập làm mặc định.
        const itemAuthor = it.author?.trim() || authorName;
        const doc: DocItem = {
          id: uuidv4(),
          type: it.type,
          title:
            it.title.trim() ||
            (it.type === 'note'
              ? 'New note'
              : it.type === 'html'
                ? 'New HTML'
                : 'New document'),
          content: it.content,
          createdAt: now,
          updatedAt: now,
          order: scope.length + i,
          ...(itemAuthor ? { author: itemAuthor } : {}),
          ...(folderId ? { folderId } : {}),
          ...(isFolderShared ? { isShared: true } : {}),
        };
        created.push(doc);
        writes[`users/${uid}/documents/${doc.id}`] = doc;
        // Nếu tạo trong folder đang chia sẻ (hoặc có tổ tiên chia sẻ) ⇒ thêm luôn vào bản công khai.
        if (isFolderShared) {
          writes[`shared/d/${doc.id}`] = { document: doc, ownerId: uid };
        }
        for (const sf of sharedAncestors) {
          writes[`shared/f/${sf.id}/documents/${doc.id}`] = doc;
        }
      });
      stateRef.current.documents = [...cur, ...created];
      commit(writes);
      return created;
    },
    [uid, authorName, commit],
  );

  const updateDocument = useCallback(
    (id: string, updates: DocUpdates) => {
      if (!db || !uid) return;
      const cur = stateRef.current.documents.find((d) => d.id === id);
      const now = new Date().toISOString();
      // Ghi nhiều đường dẫn cùng lúc (multi-path update) từ gốc cây dữ liệu.
      const writes: Record<string, unknown> = {
        [`users/${uid}/documents/${id}/updatedAt`]: now,
      };
      for (const [k, v] of Object.entries(updates)) {
        writes[`users/${uid}/documents/${id}/${k}`] = v;
      }
      if (cur) {
        const sharedAncestors = getSharedAncestors(stateRef.current.folders, cur.folderId);
        const isFolderShared = sharedAncestors.length > 0;
        const willBeShared = cur.isShared || isFolderShared;
        const disablePublicEdit =
          updates.type !== undefined &&
          !isPublicEditableType(updates.type) &&
          Boolean(cur.allowPublicEdit);
        const merged: DocItem = {
          ...cur,
          ...updates,
          updatedAt: now,
          ...(willBeShared ? { isShared: true } : {}),
          ...(disablePublicEdit ? { allowPublicEdit: false } : {}),
        };
        if (isFolderShared && !cur.isShared) {
          writes[`users/${uid}/documents/${id}/isShared`] = true;
        }
        if (disablePublicEdit) {
          writes[`users/${uid}/documents/${id}/allowPublicEdit`] = false;
        }
        // Nếu tài liệu đang chia sẻ công khai hoặc trong folder chia sẻ, cập nhật bản sao shared/d/{id}.
        if (willBeShared) {
          writes[`shared/d/${id}`] = { document: merged, ownerId: uid };
        }
        // Nếu tài liệu nằm trong folder đang chia sẻ (hoặc có tổ tiên chia sẻ), cập nhật bản trong folder công khai.
        for (const sf of sharedAncestors) {
          writes[`shared/f/${sf.id}/documents/${id}`] = merged;
        }
        stateRef.current.documents = stateRef.current.documents.map((d) =>
          d.id === id ? merged : d,
        );
      }
      commit(writes);
    },
    [uid, commit],
  );

  const deleteDocument = useCallback(
    (id: string) => {
      if (!db || !uid) return;
      const cur = stateRef.current.documents.find((d) => d.id === id);
      const writes: Record<string, unknown> = {
        [`users/${uid}/documents/${id}`]: null,
      };
      // Xóa luôn bản công khai nếu đang chia sẻ.
      if (cur?.isShared) writes[`shared/d/${id}`] = null;
      // Gỡ khỏi bản công khai của folder nếu folder (hoặc tổ tiên) đang chia sẻ.
      const sharedAncestors = getSharedAncestors(stateRef.current.folders, cur?.folderId);
      for (const sf of sharedAncestors) {
        writes[`shared/f/${sf.id}/documents/${id}`] = null;
      }
      commit(writes);
    },
    [uid, commit],
  );

  const toggleShareDocument = useCallback(
    (id: string) => {
      if (!db || !uid) return;
      const cur = stateRef.current.documents.find((d) => d.id === id);
      if (!cur) return;
      const sharedAncestors = getSharedAncestors(stateRef.current.folders, cur.folderId);
      const isFolderShared = sharedAncestors.length > 0;
      if (isFolderShared && cur.isShared) {
        toastInfo('Tài liệu nằm trong thư mục đang chia sẻ công khai. Hãy chuyển ra ngoài nếu không muốn chia sẻ.');
        return;
      }
      const enabling = !cur.isShared;
      const writes: Record<string, unknown> = {
        [`users/${uid}/documents/${id}/isShared`]: enabling,
      };
      if (enabling) {
        const merged: DocItem = { ...cur, isShared: true };
        writes[`shared/d/${id}`] = { document: merged, ownerId: uid };
      } else {
        // Tắt chia sẻ → xóa bản công khai và tắt luôn quyền sửa công khai (nếu đang bật).
        writes[`shared/d/${id}`] = null;
        if (cur.allowPublicEdit) {
          writes[`users/${uid}/documents/${id}/allowPublicEdit`] = false;
        }
      }
      commit(writes);
    },
    [uid, commit, toastInfo],
  );

  const togglePublicEditDocument = useCallback(
    (id: string) => {
      if (!db || !uid) return;
      const cur = stateRef.current.documents.find((d) => d.id === id);
      if (!cur || !isPublicEditableType(cur.type)) return;
      const sharedAncestors = getSharedAncestors(stateRef.current.folders, cur.folderId);
      const isShared = Boolean(cur.isShared) || sharedAncestors.length > 0;
      if (!isShared) return;

      const enabling = !cur.allowPublicEdit;
      const merged: DocItem = { ...cur, isShared: true, allowPublicEdit: enabling };
      const writes: Record<string, unknown> = {
        [`users/${uid}/documents/${id}/allowPublicEdit`]: enabling,
      };
      if (cur.isShared) {
        writes[`shared/d/${id}/document/allowPublicEdit`] = enabling;
      } else {
        writes[`users/${uid}/documents/${id}/isShared`] = true;
        writes[`shared/d/${id}`] = { document: merged, ownerId: uid };
      }
      for (const sf of sharedAncestors) {
        writes[`shared/f/${sf.id}/documents/${id}/allowPublicEdit`] = enabling;
        if (!cur.isShared) {
          writes[`shared/f/${sf.id}/documents/${id}/isShared`] = true;
        }
      }
      stateRef.current.documents = stateRef.current.documents.map((d) =>
        d.id === id ? merged : d,
      );
      commit(writes);
    },
    [uid, commit],
  );

  // Đổi màu sticky của tài liệu. Màu chỉ là trang trí (folder kiểu sticky) nên
  // KHÔNG cập nhật updatedAt. Ghi field con để đồng bộ cả bản công khai.
  const setDocumentColor = useCallback(
    (id: string, color: StickyColor) => {
      if (!db || !uid) return;
      const cur = stateRef.current.documents.find((d) => d.id === id);
      const sharedAncestors = getSharedAncestors(stateRef.current.folders, cur?.folderId);
      const isShared = cur?.isShared || sharedAncestors.length > 0;
      const writes: Record<string, unknown> = {
        [`users/${uid}/documents/${id}/color`]: color,
      };
      // Tài liệu đang chia sẻ lẻ (hoặc nằm trong folder chia sẻ) ⇒ cập nhật bản shared/d/{id}.
      if (isShared) writes[`shared/d/${id}/document/color`] = color;
      // Tài liệu nằm trong folder đang chia sẻ ⇒ cập nhật bản trong folder công khai.
      for (const sf of sharedAncestors) {
        writes[`shared/f/${sf.id}/documents/${id}/color`] = color;
      }
      commit(writes);
    },
    [uid, commit],
  );

  const addFolder = useCallback(
    (name?: string, viewType?: FolderViewType, parentId?: string): Folder | null => {
      if (!db || !uid) return null;
      const cur = stateRef.current.folders;
      const scope = cur.filter((f) => (f.parentId ?? '') === (parentId ?? ''));
      const now = new Date().toISOString();
      const created: Folder = {
        id: uuidv4(),
        name: name ?? 'Folder mới',
        order: scope.length,
        createdAt: now,
        viewType: viewType ?? 'list',
        ...(parentId ? { parentId } : {}),
      };
      stateRef.current.folders = [...cur, created];
      const writes: Record<string, unknown> = {
        [`users/${uid}/folders/${created.id}`]: created,
      };
      // Nếu tạo trong thư mục đang chia sẻ (hoặc có tổ tiên chia sẻ)
      const sharedAncestors = getSharedAncestors(cur, parentId);
      for (const sf of sharedAncestors) {
        writes[`shared/f/${sf.id}/subfolders/${created.id}`] = created;
      }
      commit(writes);
      return created;
    },
    [uid, commit],
  );

  const renameFolder = useCallback(
    (id: string, name: string) => {
      if (!db || !uid) return;
      const writes: Record<string, unknown> = {
        [`users/${uid}/folders/${id}/name`]: name,
      };
      // Nếu folder đang chia sẻ, đổi tên luôn trong bản công khai.
      if (findSharedFolder(stateRef.current.folders, id)) {
        writes[`shared/f/${id}/folder/name`] = name;
      }
      // Nếu folder là subfolder của một folder đang chia sẻ:
      const cur = stateRef.current.folders.find((f) => f.id === id);
      if (cur?.parentId) {
        const sharedAncestors = getSharedAncestors(stateRef.current.folders, cur.parentId);
        for (const sf of sharedAncestors) {
          writes[`shared/f/${sf.id}/subfolders/${id}/name`] = name;
        }
      }
      // Folder đã mirror lên Drive: đánh dấu cần đổi tên folder Drive (làm sau,
      // cần token). Chưa từng mirror (không có driveFolderId) thì khỏi.
      if (cur?.driveFolderId) {
        writes[`users/${uid}/folders/${id}/drivePendingRename`] = true;
      }
      commit(writes);
    },
    [uid, commit],
  );

  const moveFolder = useCallback(
    (id: string, targetParentId: string | undefined) => {
      if (!db || !uid) return;
      const cur = stateRef.current.folders.find((f) => f.id === id);
      if (!cur) return;
      if ((cur.parentId ?? '') === (targetParentId ?? '')) return; // đã ở đúng vị trí

      if (!isValidMoveFolder(id, targetParentId, stateRef.current.folders)) {
        toastError('Không thể di chuyển thư mục vào vị trí này.');
        return;
      }

      const scope = stateRef.current.folders.filter(
        (f) => f.id !== id && (f.parentId ?? '') === (targetParentId ?? ''),
      );

      const writes: Record<string, unknown> = {
        [`users/${uid}/folders/${id}/parentId`]: targetParentId ?? null,
        [`users/${uid}/folders/${id}/order`]: scope.length,
      };

      // Lấy danh sách folder con cháu của id (bao gồm cả id)
      const descendantIds = [id, ...getFolderDescendantIds(id, stateRef.current.folders)];
      const descendantSet = new Set(descendantIds);

      // Gỡ khỏi các shared ancestors cũ
      const oldSharedAncestors = getSharedAncestors(stateRef.current.folders, cur.parentId);
      for (const sf of oldSharedAncestors) {
        for (const dId of descendantIds) {
          writes[`shared/f/${sf.id}/subfolders/${dId}`] = null;
        }
        for (const doc of stateRef.current.documents) {
          if (doc.folderId && descendantSet.has(doc.folderId)) {
            writes[`shared/f/${sf.id}/documents/${doc.id}`] = null;
          }
        }
        for (const s of stateRef.current.skills) {
          if (descendantSet.has(s.folderId)) {
            writes[`shared/f/${sf.id}/skills/${s.id}`] = null;
          }
        }
      }

      // Thêm vào các shared ancestors mới
      const newSharedAncestors = getSharedAncestors(stateRef.current.folders, targetParentId);
      const isOldShared = oldSharedAncestors.length > 0;
      const isTargetShared = newSharedAncestors.length > 0;

      // Cập nhật vị trí folder trong stateRef TRƯỚC khi xét chia sẻ của từng item,
      // để getSharedAncestors bên dưới tính theo cây thư mục SAU khi di chuyển.
      stateRef.current.folders = stateRef.current.folders.map((f) =>
        f.id === id ? { ...f, parentId: targetParentId, order: scope.length } : f,
      );
      // Item vẫn còn thừa hưởng chia sẻ từ một folder trong cây con (vd. folder con
      // tự bật chia sẻ) thì KHÔNG được tắt chia sẻ khi rời folder cha chia sẻ.
      const stillShared = (folderId?: string) =>
        getSharedAncestors(stateRef.current.folders, folderId).length > 0;

      if (isTargetShared) {
        for (const doc of stateRef.current.documents) {
          if (doc.folderId && descendantSet.has(doc.folderId) && !doc.isShared) {
            writes[`users/${uid}/documents/${doc.id}/isShared`] = true;
            const updated = { ...doc, isShared: true };
            writes[`shared/d/${doc.id}`] = { document: updated, ownerId: uid };
          }
        }
        for (const s of stateRef.current.skills) {
          if (descendantSet.has(s.folderId) && !s.isShared) {
            writes[`users/${uid}/skills/${s.id}/isShared`] = true;
            const updated = { ...s, isShared: true };
            writes[`shared/skill/${s.id}`] = { skill: updated, ownerId: uid };
          }
        }
        stateRef.current.documents = stateRef.current.documents.map((doc) =>
          doc.folderId && descendantSet.has(doc.folderId) && !doc.isShared
            ? { ...doc, isShared: true }
            : doc,
        );
        stateRef.current.skills = stateRef.current.skills.map((s) =>
          descendantSet.has(s.folderId) && !s.isShared
            ? { ...s, isShared: true }
            : s,
        );
      } else if (isOldShared && !cur.isShared) {
        // Chuyển folder ra ngoài thư mục chia sẻ sang nơi không chia sẻ ⇒ tắt chia sẻ toàn bộ file bên trong.
        const docToUnshare = (doc: DocItem) =>
          Boolean(doc.folderId && descendantSet.has(doc.folderId) && !stillShared(doc.folderId));
        const skillToUnshare = (s: SkillItem) =>
          descendantSet.has(s.folderId) && !stillShared(s.folderId);
        for (const doc of stateRef.current.documents) {
          if (docToUnshare(doc)) {
            writes[`users/${uid}/documents/${doc.id}/isShared`] = false;
            writes[`shared/d/${doc.id}`] = null;
            if (doc.allowPublicEdit) {
              writes[`users/${uid}/documents/${doc.id}/allowPublicEdit`] = false;
            }
          }
        }
        for (const s of stateRef.current.skills) {
          if (skillToUnshare(s)) {
            writes[`users/${uid}/skills/${s.id}/isShared`] = false;
            writes[`shared/skill/${s.id}`] = null;
          }
        }
        stateRef.current.documents = stateRef.current.documents.map((doc) =>
          docToUnshare(doc)
            ? { ...doc, isShared: false, ...(doc.allowPublicEdit ? { allowPublicEdit: false } : {}) }
            : doc,
        );
        stateRef.current.skills = stateRef.current.skills.map((s) =>
          skillToUnshare(s) ? { ...s, isShared: false } : s,
        );
      }

      for (const sf of newSharedAncestors) {
        for (const dId of descendantIds) {
          const f = stateRef.current.folders.find((x) => x.id === dId);
          if (f) {
            const updated = dId === id ? { ...f, parentId: targetParentId, order: scope.length } : f;
            writes[`shared/f/${sf.id}/subfolders/${dId}`] = updated;
          }
        }
        for (const doc of stateRef.current.documents) {
          if (doc.folderId && descendantSet.has(doc.folderId)) {
            const updatedDoc = isTargetShared ? { ...doc, isShared: true } : doc;
            writes[`shared/f/${sf.id}/documents/${doc.id}`] = updatedDoc;
          }
        }
        // stateRef.current.skills đã mang isShared mới ở nhánh isTargetShared phía trên.
        for (const s of stateRef.current.skills) {
          if (descendantSet.has(s.folderId)) {
            writes[`shared/f/${sf.id}/skills/${s.id}`] = s;
          }
        }
      }

      commit(writes);
    },
    [uid, commit, toastError],
  );

  // Đổi kiểu hiển thị tài liệu trong folder (list ↔ sticky).
  const setFolderViewType = useCallback(
    (id: string, viewType: FolderViewType) => {
      if (!db || !uid) return;
      const writes: Record<string, unknown> = {
        [`users/${uid}/folders/${id}/viewType`]: viewType,
      };
      // Folder đang chia sẻ ⇒ đồng bộ kiểu hiển thị sang bản công khai.
      if (findSharedFolder(stateRef.current.folders, id)) {
        writes[`shared/f/${id}/folder/viewType`] = viewType;
      }
      commit(writes);
    },
    [uid, commit],
  );

  const deleteFolder = useCallback(
    (id: string) => {
      if (!db || !uid) return;
      const docs = stateRef.current.documents;
      const folders = stateRef.current.folders;
      const skills = stateRef.current.skills;

      // Tìm toàn bộ cây folder con cháu
      const descendantIds = getFolderDescendantIds(id, folders);
      const allFolderIds = [id, ...descendantIds];
      const allFolderSet = new Set(allFolderIds);

      const writes: Record<string, unknown> = {};

      // Gỡ khỏi subfolders của bất kỳ shared ancestor nào của folder cha
      const currentFolder = folders.find((f) => f.id === id);
      if (currentFolder?.parentId) {
        const sharedAncestors = getSharedAncestors(folders, currentFolder.parentId);
        for (const sf of sharedAncestors) {
          for (const fId of allFolderIds) {
            writes[`shared/f/${sf.id}/subfolders/${fId}`] = null;
          }
          // Gỡ luôn tài liệu/skill của cây bị xóa khỏi bản công khai của tổ tiên,
          // nếu không chúng vẫn hiện cho người xem link folder cha dù đã bị xóa.
          for (const d of docs) {
            if (d.folderId && allFolderSet.has(d.folderId)) {
              writes[`shared/f/${sf.id}/documents/${d.id}`] = null;
            }
          }
          for (const s of skills) {
            if (allFolderSet.has(s.folderId)) {
              writes[`shared/f/${sf.id}/skills/${s.id}`] = null;
            }
          }
        }
      }

      const ownedFileIds: string[] = [];

      // Xóa tất cả các folders trong allFolderIds
      for (const fId of allFolderIds) {
        writes[`users/${uid}/folders/${fId}`] = null;
        const f = folders.find((x) => x.id === fId);
        if (f?.isShared) {
          writes[`shared/f/${fId}`] = null;
        }
      }

      // Xóa tất cả tài liệu thuộc các folder bị xóa
      for (const d of docs) {
        if (d.folderId && allFolderSet.has(d.folderId)) {
          writes[`users/${uid}/documents/${d.id}`] = null;
          if (d.isShared) writes[`shared/d/${d.id}`] = null;
          if (d.type === 'pdf' && d.driveOwned === true && d.content.trim()) {
            ownedFileIds.push(d.content);
          }
        }
      }

      // Xóa tất cả skill thuộc các folder bị xóa
      for (const s of skills) {
        if (allFolderSet.has(s.folderId)) {
          writes[`users/${uid}/skills/${s.id}`] = null;
          if (s.isShared) writes[`shared/skill/${s.id}`] = null;
          if (s.driveOwned === true && s.fileId.trim()) {
            ownedFileIds.push(s.fileId);
          }
        }
      }

      // Hàng đợi Drive: nếu folder gốc hoặc bất kỳ folder con nào có driveFolderId
      for (const fId of allFolderIds) {
        const f = folders.find((x) => x.id === fId);
        if (f?.driveFolderId) {
          const taskId = uuidv4();
          const task: DriveDeleteTask = {
            id: taskId,
            kind: 'deleteFolder',
            driveFolderId: f.driveFolderId,
            fileIds: ownedFileIds,
            folderName: f.name,
            createdAt: new Date().toISOString(),
          };
          writes[`users/${uid}/driveSyncQueue/${taskId}`] = task;
        }
      }

      commit(writes);
    },
    [uid, commit],
  );

  const toggleShareFolder = useCallback(
    (id: string) => {
      if (!db || !uid) return;
      const folder = stateRef.current.folders.find((f) => f.id === id);
      if (!folder) return;
      const enabling = !folder.isShared;
      const writes: Record<string, unknown> = {
        [`users/${uid}/folders/${id}/isShared`]: enabling,
      };
      if (enabling) {
        stateRef.current.folders = stateRef.current.folders.map((f) =>
          f.id === id ? { ...f, isShared: true } : f,
        );
        const allSubfolderIds = getFolderDescendantIds(id, stateRef.current.folders);
        const allFolderIds = [id, ...allSubfolderIds];
        const allFolderSet = new Set(allFolderIds);

        const subfoldersMap: Record<string, Folder> = {};
        for (const sfId of allSubfolderIds) {
          const sf = stateRef.current.folders.find((f) => f.id === sfId);
          if (sf) subfoldersMap[sf.id] = sf;
        }

        // Gom toàn bộ tài liệu VÀ skill của folder + mọi subfolder thành bản sao công khai
        // (bất kể viewType: folder list vẫn có thể chứa subfolder kiểu skill), đồng thời
        // chuyển chúng sang mode chia sẻ (isShared: true + mirror shared/d hoặc shared/skill).
        const docsMap: Record<string, DocItem> = {};
        stateRef.current.documents = stateRef.current.documents.map((d) => {
          if (d.folderId && allFolderSet.has(d.folderId)) {
            const sharedDoc: DocItem = { ...d, isShared: true };
            docsMap[d.id] = sharedDoc;
            writes[`users/${uid}/documents/${d.id}/isShared`] = true;
            writes[`shared/d/${d.id}`] = { document: sharedDoc, ownerId: uid };
            return sharedDoc;
          }
          return d;
        });
        const skillsMap: Record<string, SkillItem> = {};
        stateRef.current.skills = stateRef.current.skills.map((s) => {
          if (allFolderSet.has(s.folderId)) {
            const sharedSkill: SkillItem = { ...s, isShared: true };
            skillsMap[s.id] = sharedSkill;
            writes[`users/${uid}/skills/${s.id}/isShared`] = true;
            writes[`shared/skill/${s.id}`] = { skill: sharedSkill, ownerId: uid };
            return sharedSkill;
          }
          return s;
        });
        writes[`shared/f/${id}`] = {
          folder: { ...folder, isShared: true },
          ownerId: uid,
          documents: docsMap,
          skills: skillsMap,
          subfolders: subfoldersMap,
        };
      } else {
        // Tắt chia sẻ → xóa cả cụm công khai.
        writes[`shared/f/${id}`] = null;
        stateRef.current.folders = stateRef.current.folders.map((f) =>
          f.id === id ? { ...f, isShared: false } : f,
        );
        // Tắt mode chia sẻ cho các file trong folder này nếu không còn folder cha nào đang chia sẻ.
        const allSubfolderIds = getFolderDescendantIds(id, stateRef.current.folders);
        const allFolderIds = [id, ...allSubfolderIds];
        const allFolderSet = new Set(allFolderIds);

        // Chỉ tắt mode chia sẻ cho item KHÔNG còn thừa hưởng chia sẻ từ folder nào khác
        // (folder cha/ông đang chia sẻ, hoặc chính folder con của nó tự bật chia sẻ).
        // stateRef.current.folders đã đánh dấu folder này isShared=false ở trên.
        const stillShared = (folderId?: string) =>
          getSharedAncestors(stateRef.current.folders, folderId).length > 0;
        stateRef.current.documents = stateRef.current.documents.map((d) => {
          if (d.folderId && allFolderSet.has(d.folderId) && !stillShared(d.folderId)) {
            writes[`users/${uid}/documents/${d.id}/isShared`] = false;
            writes[`shared/d/${d.id}`] = null;
            if (d.allowPublicEdit) {
              writes[`users/${uid}/documents/${d.id}/allowPublicEdit`] = false;
            }
            return { ...d, isShared: false, ...(d.allowPublicEdit ? { allowPublicEdit: false } : {}) };
          }
          return d;
        });
        stateRef.current.skills = stateRef.current.skills.map((s) => {
          if (allFolderSet.has(s.folderId) && !stillShared(s.folderId)) {
            writes[`users/${uid}/skills/${s.id}/isShared`] = false;
            writes[`shared/skill/${s.id}`] = null;
            return { ...s, isShared: false };
          }
          return s;
        });
      }
      commit(writes);
    },
    [uid, commit],
  );

  const togglePinFolder = useCallback(
    (id: string) => {
      if (!db || !uid) return;
      const folder = stateRef.current.folders.find((f) => f.id === id);
      if (!folder) return;
      // Ghim là tùy chọn sắp xếp CỦA RIÊNG chủ sở hữu → chỉ ghi bản riêng tư,
      // KHÔNG đồng bộ vào bản công khai shared/f/{id} (người xem không quan tâm thứ tự này).
      commitSet(`users/${uid}/folders/${id}/isPinned`, !folder.isPinned);
    },
    [uid, commitSet],
  );

  const togglePinDocument = useCallback(
    (id: string) => {
      if (!db || !uid) return;
      const cur = stateRef.current.documents.find((d) => d.id === id);
      if (!cur) return;
      // Ghim ghi chú là tùy chọn sắp xếp CỦA RIÊNG chủ sở hữu (giống ghim folder):
      // chỉ ghi bản riêng tư, KHÔNG đồng bộ sang bản công khai shared/* (người xem
      // không quan tâm tới thứ tự ghim của mình).
      commitSet(`users/${uid}/documents/${id}/isPinned`, !cur.isPinned);
    },
    [uid, commitSet],
  );

  const moveDocument = useCallback(
    (id: string, folderId: string | undefined) => {
      if (!db || !uid) return;
      const cur = stateRef.current.documents.find((d) => d.id === id);
      if (!cur) return;
      if ((cur.folderId ?? '') === (folderId ?? '')) return; // đã ở đúng chỗ
      const now = new Date().toISOString();
      // order = về cuối phạm vi folder đích.
      const scope = stateRef.current.documents.filter(
        (d) => d.id !== id && (d.folderId ?? '') === (folderId ?? ''),
      );
      const oldSharedAncestors = getSharedAncestors(stateRef.current.folders, cur.folderId);
      const newSharedAncestors = getSharedAncestors(stateRef.current.folders, folderId);
      const isTargetShared = newSharedAncestors.length > 0;
      const isOldShared = oldSharedAncestors.length > 0;

      // Vào folder chia sẻ ⇒ tự động chia sẻ; rời khỏi folder chia sẻ sang nơi không chia sẻ ⇒ tắt chia sẻ.
      let willBeShared = Boolean(cur.isShared);
      if (isTargetShared) {
        willBeShared = true;
      } else if (isOldShared) {
        willBeShared = false;
      }

      const writes: Record<string, unknown> = {
        // folderId = null để gỡ trường khi đưa ra ngoài (không folder).
        [`users/${uid}/documents/${id}/folderId`]: folderId ?? null,
        [`users/${uid}/documents/${id}/order`]: scope.length,
        [`users/${uid}/documents/${id}/updatedAt`]: now,
      };
      if (willBeShared) {
        if (!cur.isShared) {
          writes[`users/${uid}/documents/${id}/isShared`] = true;
        }
      } else {
        if (cur.isShared) {
          writes[`users/${uid}/documents/${id}/isShared`] = false;
          writes[`shared/d/${id}`] = null;
        }
        if (cur.allowPublicEdit) {
          writes[`users/${uid}/documents/${id}/allowPublicEdit`] = false;
        }
      }
      // PDF: đánh dấu "cần đồng bộ Drive" (di chuyển file sang folder Drive mới) —
      // KHÔNG làm ngay vì không có Google token tại đây. Banner sẽ lo.
      // - driveOwned===false (dán-link): bỏ qua, app không đụng được file đó.
      // - driveOwned===true: chắc chắn đồng bộ.
      // - driveOwned===undefined (PDF cũ chưa phân loại): vẫn đánh dấu; lúc sync sẽ
      //   tự phân loại — di chuyển được ⇒ đặt driveOwned=true; 403 ⇒ false.
      if (cur.type === 'pdf' && cur.driveOwned !== false) {
        writes[`users/${uid}/documents/${id}/drivePendingSync`] = true;
      }
      const moved: DocItem = {
        ...cur,
        folderId,
        order: scope.length,
        updatedAt: now,
        isShared: willBeShared,
        ...(!willBeShared && cur.allowPublicEdit ? { allowPublicEdit: false } : {}),
      };
      // Đồng bộ bản chia sẻ nếu tài liệu đang công khai hoặc chuyển vào folder chia sẻ.
      if (willBeShared) {
        writes[`shared/d/${id}`] = { document: moved, ownerId: uid };
      }
      // Gỡ khỏi folder cũ nếu folder cũ (hoặc tổ tiên) đang chia sẻ.
      for (const sf of oldSharedAncestors) {
        writes[`shared/f/${sf.id}/documents/${id}`] = null;
      }
      // Thêm vào folder mới nếu folder mới (hoặc tổ tiên) đang chia sẻ.
      for (const sf of newSharedAncestors) {
        writes[`shared/f/${sf.id}/documents/${id}`] = moved;
      }
      stateRef.current.documents = stateRef.current.documents.map((d) =>
        d.id === id ? moved : d,
      );
      commit(writes);
    },
    [uid, commit],
  );

  // --- Skill AI (folder viewType='skill') -----------------------------------
  // Skill là kiểu dữ liệu RIÊNG (users/{uid}/skills), không phải DocItem. Mọi
  // mutator vẫn theo đúng pattern: đọc stateRef, gom writes, commit một lần, và
  // đồng bộ bản công khai (shared/skill/{id} hoặc shared/f/{folderId}/skills/{id})
  // nếu skill / folder đang chia sẻ.
  const addSkill = useCallback(
    (fields: NewSkill): SkillItem | null => {
      if (!db || !uid) return null;
      const cur = stateRef.current.skills;
      // order tính trong phạm vi cùng folder skill.
      const scope = cur.filter((s) => s.folderId === fields.folderId);
      const sharedAncestors = getSharedAncestors(stateRef.current.folders, fields.folderId);
      const isFolderShared = sharedAncestors.length > 0;
      const now = new Date().toISOString();
      const created: SkillItem = {
        id: uuidv4(),
        title: fields.title.trim() || 'Skill mới',
        description: fields.description.trim(),
        content: fields.content,
        folderId: fields.folderId,
        order: scope.length,
        createdAt: now,
        updatedAt: now,
        fileId: fields.fileId,
        ...(fields.icon ? { icon: fields.icon } : {}),
        ...(fields.tags && fields.tags.length ? { tags: fields.tags } : {}),
        ...(fields.prompts && fields.prompts.length ? { prompts: fields.prompts } : {}),
        ...(fields.fileName ? { fileName: fields.fileName } : {}),
        ...(typeof fields.fileSize === 'number' ? { fileSize: fields.fileSize } : {}),
        ...(typeof fields.driveOwned === 'boolean' ? { driveOwned: fields.driveOwned } : {}),
        // author: ưu tiên tên người dùng nhập (vì người upload có thể không phải
        // tác giả gốc của skill); rỗng thì rơi về tên người đang đăng nhập.
        ...((fields.author?.trim() || authorName)
          ? { author: fields.author?.trim() || authorName }
          : {}),
        ...(isFolderShared ? { isShared: true } : {}),
      };
      const writes: Record<string, unknown> = {
        [`users/${uid}/skills/${created.id}`]: created,
      };
      if (isFolderShared) {
        writes[`shared/skill/${created.id}`] = { skill: created, ownerId: uid };
      }
      // Tạo trong folder skill đang chia sẻ ⇒ thêm vào bản công khai của folder.
      for (const sf of sharedAncestors) {
        writes[`shared/f/${sf.id}/skills/${created.id}`] = created;
      }
      stateRef.current.skills = [...cur, created];
      commit(writes);
      return created;
    },
    [uid, authorName, commit],
  );

  const updateSkill = useCallback(
    (id: string, updates: SkillUpdates) => {
      if (!db || !uid) return;
      const cur = stateRef.current.skills.find((s) => s.id === id);
      const now = new Date().toISOString();
      const writes: Record<string, unknown> = {
        [`users/${uid}/skills/${id}/updatedAt`]: now,
      };
      for (const [k, v] of Object.entries(updates)) {
        writes[`users/${uid}/skills/${id}/${k}`] = v;
      }
      if (cur) {
        const sharedAncestors = getSharedAncestors(stateRef.current.folders, cur.folderId);
        const isFolderShared = sharedAncestors.length > 0;
        const willBeShared = cur.isShared || isFolderShared;
        const merged: SkillItem = {
          ...cur,
          ...updates,
          updatedAt: now,
          ...(willBeShared ? { isShared: true } : {}),
        };
        if (isFolderShared && !cur.isShared) {
          writes[`users/${uid}/skills/${id}/isShared`] = true;
        }
        // Skill đang chia sẻ lẻ (hoặc nằm trong folder chia sẻ) ⇒ cập nhật bản shared/skill/{id}.
        if (willBeShared) {
          writes[`shared/skill/${id}`] = { skill: merged, ownerId: uid };
        }
        // Skill nằm trong folder đang chia sẻ ⇒ cập nhật bản trong folder công khai.
        for (const sf of sharedAncestors) {
          writes[`shared/f/${sf.id}/skills/${id}`] = merged;
        }
        stateRef.current.skills = stateRef.current.skills.map((s) =>
          s.id === id ? merged : s,
        );
      }
      commit(writes);
    },
    [uid, commit],
  );

  const deleteSkill = useCallback(
    (id: string) => {
      if (!db || !uid) return;
      const cur = stateRef.current.skills.find((s) => s.id === id);
      const writes: Record<string, unknown> = {
        [`users/${uid}/skills/${id}`]: null,
      };
      // Xóa bản công khai nếu đang chia sẻ lẻ.
      if (cur?.isShared) writes[`shared/skill/${id}`] = null;
      // Gỡ khỏi bản công khai của folder nếu folder đang chia sẻ.
      const sharedAncestors = getSharedAncestors(stateRef.current.folders, cur?.folderId);
      for (const sf of sharedAncestors) {
        writes[`shared/f/${sf.id}/skills/${id}`] = null;
      }
      // File nén do app upload ⇒ đẩy việc xóa file Drive vào hàng đợi (cần token,
      // banner xử lý sau). Dán-link (driveOwned !== true) thì không đụng tới.
      if (cur?.driveOwned === true && cur.fileId.trim()) {
        const taskId = uuidv4();
        const task: DriveDeleteTask = {
          id: taskId,
          kind: 'deleteFile',
          fileId: cur.fileId,
          folderName: cur.title,
          createdAt: new Date().toISOString(),
        };
        writes[`users/${uid}/driveSyncQueue/${taskId}`] = task;
      }
      commit(writes);
    },
    [uid, commit],
  );

  const toggleShareSkill = useCallback(
    (id: string) => {
      if (!db || !uid) return;
      const cur = stateRef.current.skills.find((s) => s.id === id);
      if (!cur) return;
      const sharedAncestors = getSharedAncestors(stateRef.current.folders, cur.folderId);
      const isFolderShared = sharedAncestors.length > 0;
      if (isFolderShared && cur.isShared) {
        toastInfo('Skill nằm trong thư mục đang chia sẻ công khai. Hãy chuyển ra ngoài nếu không muốn chia sẻ.');
        return;
      }
      const enabling = !cur.isShared;
      const writes: Record<string, unknown> = {
        [`users/${uid}/skills/${id}/isShared`]: enabling,
      };
      if (enabling) {
        const merged: SkillItem = { ...cur, isShared: true };
        writes[`shared/skill/${id}`] = { skill: merged, ownerId: uid };
      } else {
        writes[`shared/skill/${id}`] = null;
      }
      commit(writes);
    },
    [uid, commit, toastInfo],
  );

  // --- Mutator phục vụ đồng bộ folder Drive (ghi cờ/đường dẫn đơn lẻ) ---------
  const setFolderDriveId = useCallback(
    (folderId: string, driveFolderId: string) => {
      if (!db || !uid) return;
      commitSet(`users/${uid}/folders/${folderId}/driveFolderId`, driveFolderId);
    },
    [uid, commitSet],
  );

  const setDocDriveOwned = useCallback(
    (id: string, owned: boolean) => {
      if (!db || !uid) return;
      commitSet(`users/${uid}/documents/${id}/driveOwned`, owned);
    },
    [uid, commitSet],
  );

  const clearDocPendingSync = useCallback(
    (id: string) => {
      if (!db || !uid) return;
      // null = xóa hẳn trường cờ cho gọn.
      commitSet(`users/${uid}/documents/${id}/drivePendingSync`, null);
    },
    [uid, commitSet],
  );

  const clearFolderPendingRename = useCallback(
    (id: string) => {
      if (!db || !uid) return;
      commitSet(`users/${uid}/folders/${id}/drivePendingRename`, null);
    },
    [uid, commitSet],
  );

  const removeDriveSyncTask = useCallback(
    (taskId: string) => {
      if (!db || !uid) return;
      commitSet(`users/${uid}/driveSyncQueue/${taskId}`, null);
    },
    [uid, commitSet],
  );

  return (
    <DocumentsContext.Provider
      value={{
        documents,
        folders,
        skills,
        loading,
        addDocument,
        addDocuments,
        updateDocument,
        deleteDocument,
        toggleShareDocument,
        togglePublicEditDocument,
        setDocumentColor,
        addFolder,
        renameFolder,
        moveFolder,
        deleteFolder,
        toggleShareFolder,
        setFolderViewType,
        togglePinFolder,
        togglePinDocument,
        moveDocument,
        addSkill,
        updateSkill,
        deleteSkill,
        toggleShareSkill,
        driveSyncQueue,
        setFolderDriveId,
        setDocDriveOwned,
        clearDocPendingSync,
        clearFolderPendingRename,
        removeDriveSyncTask,
      }}
    >
      {children}
    </DocumentsContext.Provider>
  );
}

export function useDocuments() {
  const ctx = useContext(DocumentsContext);
  if (!ctx) throw new Error('useDocuments must be used within DocumentsProvider');
  return ctx;
}
