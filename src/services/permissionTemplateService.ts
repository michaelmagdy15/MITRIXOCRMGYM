import { 
  collection, 
  onSnapshot, 
  doc, 
  setDoc, 
  addDoc, 
  updateDoc, 
  deleteDoc, 
  getDocs, 
  query 
} from 'firebase/firestore';
import { db, getTenantId } from '../firebase';
import { PermissionTemplate } from '../types';
import { DEFAULT_SYSTEM_TEMPLATES, getSystemTemplateId } from '../utils/permissions';

const COLLECTION_NAME = 'permission_templates';
let syncedMissingSystemTemplates = false;

/**
 * Subscribe to real-time updates for permission templates in the current tenant's database.
 * If the collection is empty, automatically seeds default system templates.
 * If existing tenants are missing newly added system templates, syncs only the missing ones once.
 */
export function subscribePermissionTemplates(
  onUpdate: (templates: PermissionTemplate[]) => void,
  onError?: (error: any) => void
): () => void {
  const colRef = collection(db, COLLECTION_NAME);

  return onSnapshot(
    colRef,
    async (snapshot) => {
      if (snapshot.empty) {
        // Auto-seed default templates if empty
        try {
          await seedDefaultPermissionTemplates();
        } catch (seedErr) {
          console.error('[Permissions] Failed to auto-seed default templates:', seedErr);
        }
        return;
      }

      if (!syncedMissingSystemTemplates) {
        syncedMissingSystemTemplates = true;
        const existingIds = new Set(snapshot.docs.map(d => d.id));
        const missingTemplates = DEFAULT_SYSTEM_TEMPLATES.filter(
          tpl => !existingIds.has(getSystemTemplateId(tpl.name))
        );
        if (missingTemplates.length > 0) {
          const tenantId = getTenantId();
          const now = new Date().toISOString();
          try {
            await Promise.all(
              missingTemplates.map(tpl =>
                setDoc(doc(colRef, getSystemTemplateId(tpl.name)), {
                  ...tpl,
                  tenantId,
                  createdAt: now,
                  updatedAt: now,
                  createdBy: 'system'
                })
              )
            );
          } catch (syncErr) {
            console.error('[Permissions] Failed to sync missing system templates:', syncErr);
          }
        }
      }

      const builtInById = new Map<string, typeof DEFAULT_SYSTEM_TEMPLATES[number]>();
      for (const tpl of DEFAULT_SYSTEM_TEMPLATES) {
        builtInById.set(getSystemTemplateId(tpl.name), tpl);
      }

      const templatesNeedingBackfill: Array<{ id: string; mergedPerms: Record<string, boolean> }> = [];

      const templates: PermissionTemplate[] = snapshot.docs.map(docSnap => {
        const data = docSnap.data();
        const rawPerms: Record<string, boolean> = data.permissions || {};
        const builtIn = builtInById.get(docSnap.id);
        let mergedPerms = rawPerms;

        if (builtIn && builtIn.permissions) {
          const missingEntries = Object.entries(builtIn.permissions).filter(
            ([key]) => typeof rawPerms[key] !== 'boolean'
          );
          if (missingEntries.length > 0) {
            mergedPerms = { ...rawPerms };
            for (const [key, val] of missingEntries) {
              mergedPerms[key] = val;
            }
            templatesNeedingBackfill.push({ id: docSnap.id, mergedPerms });
          }
        }

        return {
          id: docSnap.id,
          name: data.name || 'Unnamed Template',
          description: data.description || '',
          isSystem: !!data.isSystem,
          baseRole: data.baseRole || 'rep',
          permissions: mergedPerms,
          createdAt: data.createdAt || new Date().toISOString(),
          updatedAt: data.updatedAt || new Date().toISOString(),
          createdBy: data.createdBy || '',
          tenantId: data.tenantId || getTenantId()
        };
      });

      if (templatesNeedingBackfill.length > 0) {
        const now = new Date().toISOString();
        Promise.all(
          templatesNeedingBackfill.map(({ id, mergedPerms }) =>
            setDoc(doc(colRef, id), { permissions: mergedPerms, updatedAt: now }, { merge: true })
          )
        ).catch((backfillErr) => {
          console.warn('[Permissions] Failed to backfill new permission keys on system templates:', backfillErr);
        });
      }

      // Sort: System templates first, then alphabetical by name
      templates.sort((a, b) => {
        if (a.isSystem && !b.isSystem) return -1;
        if (!a.isSystem && b.isSystem) return 1;
        return a.name.localeCompare(b.name);
      });

      onUpdate(templates);
    },
    (err) => {
      console.error('[Permissions] Snapshot error on permission_templates:', err);
      if (onError) onError(err);
    }
  );
}

/**
 * Seeds the pre-configured default system templates for a tenant.
 */
export async function seedDefaultPermissionTemplates(): Promise<void> {
  const tenantId = getTenantId();
  const now = new Date().toISOString();
  const colRef = collection(db, COLLECTION_NAME);

  for (const tpl of DEFAULT_SYSTEM_TEMPLATES) {
    const docRef = doc(colRef, getSystemTemplateId(tpl.name));
    await setDoc(docRef, {
      ...tpl,
      tenantId,
      createdAt: now,
      updatedAt: now,
      createdBy: 'system'
    }, { merge: true });
  }
}

/**
 * Create a new permission template.
 */
export async function createPermissionTemplate(
  templateData: Omit<PermissionTemplate, 'id' | 'createdAt' | 'updatedAt'>,
  userId?: string
): Promise<string> {
  const tenantId = getTenantId();
  const now = new Date().toISOString();
  const colRef = collection(db, COLLECTION_NAME);

  const docRef = await addDoc(colRef, {
    ...templateData,
    tenantId,
    createdAt: now,
    updatedAt: now,
    createdBy: userId || 'admin'
  });

  return docRef.id;
}

/**
 * Update an existing permission template.
 */
export async function updatePermissionTemplate(
  templateId: string,
  updates: Partial<Omit<PermissionTemplate, 'id' | 'createdAt'>>
): Promise<void> {
  const docRef = doc(db, COLLECTION_NAME, templateId);
  await updateDoc(docRef, {
    ...updates,
    updatedAt: new Date().toISOString()
  });
}

/**
 * Delete a permission template.
 */
export async function deletePermissionTemplate(templateId: string): Promise<void> {
  const docRef = doc(db, COLLECTION_NAME, templateId);
  await deleteDoc(docRef);
}
