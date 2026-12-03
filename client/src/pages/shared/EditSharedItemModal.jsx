import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import ModalPortal, { ModalBackdrop } from '../../components/common/ModalPortal';
import ItemFormFields from '../../components/common/ItemFormFields';
import api from '../../services/api';
import {
  decryptPrivateKey,
  encryptFieldsWithAesKey,
  encryptValueWithAesKey,
  generateItemAesKey,
  wrapItemKey,
} from '../../utils/crypto';
import { getWrapRecipients, wrapItemKeysForUsers } from '../../utils/keyWrapping';
import { checkBreachedPassword, estimateStrength } from '../../utils/breachCheck';
import { isPasswordAtRisk, isPasswordOld } from '../../utils/passwordRisk';
import {
  setSessionRsaPrivateKey,
  setSessionRsaPublicKey,
} from '../../features/auth/authSlice';
import {
  CUSTOM_FIELDS_KEY,
  getItemTypeMeta,
  parseCustomFields,
  serializeCustomFields,
} from '../../utils/itemTypes';
import { notifyVaultMutated } from '../../utils/vaultSync';
import { buildDisplayMeta } from '../../utils/displayMeta';
import { showToast } from '../../utils/toast';

function EditSharedItemModal({ open, item, decrypted, onClose, onSaved }) {
  const dispatch = useDispatch();
  const { user, sessionMasterPassword, sessionRsaPublicKey, sessionRsaPrivateKey } =
    useSelector((state) => state.auth);

  const passwordEntry = item?.password;
  const [formData, setFormData] = useState({
    name: '',
    type: 'LOGIN',
    login: '',
    encryptedPassword: '',
    encryptedNote: '',
    url: '',
    folderId: '',
    tags: [],
    isSensitive: false,
    fields: {},
    customFields: [],
  });
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    if (!open || !passwordEntry) return;
    const rawFields = decrypted?.fields || {};
    const { [CUSTOM_FIELDS_KEY]: customRaw, ...typedFields } = rawFields;
    setFormData({
      name: passwordEntry.name || '',
      type: passwordEntry.type || 'LOGIN',
      login: passwordEntry.login || '',
      encryptedPassword: decrypted?.password || '',
      encryptedNote: decrypted?.note || '',
      url: passwordEntry.url || '',
      folderId: passwordEntry.folderId || '',
      tags:
        passwordEntry.tags
          ?.map((t) => (typeof t === 'string' ? t : t.tag?.name || t.name))
          .filter(Boolean) || [],
      isSensitive: Boolean(passwordEntry.isSensitive),
      fields: typedFields || {},
      customFields: parseCustomFields(customRaw),
    });
    setLocalError('');
  }, [open, passwordEntry, decrypted]);

  if (!open || !passwordEntry) return null;

  const handleChange = (e) => {
    setLocalError('');
    setFormData((prev) => ({
      ...prev,
      [e.target.name]: e.target.value,
    }));
  };

  const handleFieldChange = (key, value) => {
    setLocalError('');
    setFormData((prev) => ({
      ...prev,
      fields: { ...prev.fields, [key]: value },
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.name?.trim()) {
      setLocalError('Item name is required');
      return;
    }

    try {
      setSaving(true);
      setLocalError('');

      let rsaPrivateKey = sessionRsaPrivateKey;
      let rsaPublicKey = sessionRsaPublicKey;

      if ((!rsaPrivateKey || !rsaPublicKey) && user?.id && sessionMasterPassword) {
        const kpRes = await api.get('/keypair');
        if (kpRes.data?.encryptedPrivateKey) {
          rsaPrivateKey = await decryptPrivateKey(
            kpRes.data.encryptedPrivateKey,
            sessionMasterPassword,
            kpRes.data.salt
          );
          dispatch(setSessionRsaPrivateKey(rsaPrivateKey));
          if (kpRes.data.publicKey) {
            rsaPublicKey = kpRes.data.publicKey;
            dispatch(setSessionRsaPublicKey(rsaPublicKey));
          }
        }
      }

      if (!user?.id || !rsaPrivateKey || !rsaPublicKey) {
        setLocalError(
          'Encryption keys are not ready. Please lock the vault and unlock again.'
        );
        return;
      }

      const { aesKeyJwk } = await generateItemAesKey();
      const encryptedPassword = formData.encryptedPassword
        ? await encryptValueWithAesKey(formData.encryptedPassword, aesKeyJwk)
        : '';
      const encryptedNote = formData.encryptedNote
        ? await encryptValueWithAesKey(formData.encryptedNote, aesKeyJwk)
        : '';

      const fieldsPayload = { ...formData.fields };
      if (formData.customFields?.length) {
        fieldsPayload[CUSTOM_FIELDS_KEY] = serializeCustomFields(formData.customFields);
      }
      const encryptedFields = await encryptFieldsWithAesKey(fieldsPayload, aesKeyJwk);

      const recipientIds = await getWrapRecipients(passwordEntry.folderId, user.id, []);
      if (passwordEntry.createdById && !recipientIds.includes(passwordEntry.createdById)) {
        recipientIds.push(passwordEntry.createdById);
      }
      if (item.sharedBy?.id && !recipientIds.includes(item.sharedBy.id)) {
        recipientIds.push(item.sharedBy.id);
      }
      try {
        const sharesRes = await api.get(`/password-shares/${passwordEntry.id}/shares`);
        for (const s of sharesRes.data || []) {
          const sid = s.sharedWithId || s.sharedWith?.id;
          if (sid && !recipientIds.includes(sid)) recipientIds.push(sid);
        }
      } catch {
        // Fallback when caller only has READ_WRITE share permission
      }

      const wrappedKeys = await wrapItemKeysForUsers(aesKeyJwk, recipientIds);
      if (!wrappedKeys[user.id] && rsaPublicKey) {
        wrappedKeys[user.id] = await wrapItemKey(aesKeyJwk, rsaPublicKey);
      }

      const isLogin = formData.type === 'LOGIN';
      const strengthScore = isLogin ? estimateStrength(formData.encryptedPassword) : 5;
      const breach = isLogin
        ? await checkBreachedPassword(formData.encryptedPassword)
        : { breached: false };
      const atRisk = isLogin
        ? (formData.encryptedPassword && breach.breached) ||
          isPasswordAtRisk(formData.encryptedPassword)
        : false;

      await api.put(`/passwords/${passwordEntry.id}`, {
        name: formData.name.trim(),
        type: formData.type,
        login: formData.login,
        encryptedPassword,
        encryptedNote,
        encryptedFields,
        displayMeta: buildDisplayMeta(formData.type, fieldsPayload, formData.login),
        wrappedKeys: Object.keys(wrappedKeys).length > 0 ? wrappedKeys : null,
        url: formData.url,
        folderId: passwordEntry.folderId,
        tags: formData.tags,
        isSensitive: formData.isSensitive,
        strengthScore,
        isWeak: strengthScore <= 2,
        isOld: isPasswordOld(passwordEntry.lastUpdatedAt, passwordEntry.createdAt),
        isAtRisk: atRisk,
      });

      notifyVaultMutated({
        id: passwordEntry.id,
        action: 'UPDATE',
        password: formData.encryptedPassword,
        note: formData.encryptedNote,
        fields: fieldsPayload,
      });

      showToast('Shared item updated successfully', 'success');
      onSaved?.({
        shareId: item.id,
        password: formData.encryptedPassword,
        note: formData.encryptedNote,
        fields: fieldsPayload,
      });
      onClose();
    } catch (err) {
      console.error('Update shared item error:', err);
      setLocalError(
        err?.response?.data?.message || err?.message || 'Failed to update credential'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalPortal open={open} onClose={onClose} closeOnEscape={false}>
      <ModalBackdrop onClose={onClose} disableBackdropClick={true}>
        <div
          className="w-full max-w-2xl bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-4 sm:p-6 max-h-[92vh] overflow-y-auto my-auto"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-3 mb-5">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                  Edit Shared Item
                </h2>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                  {getItemTypeMeta(formData.type || 'LOGIN')?.label || 'Login'}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1 dark:text-slate-400 truncate">
                Update details for &ldquo;{formData.name || 'item'}&rdquo;
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-500 dark:text-slate-400 p-1 shrink-0"
            >
              <X size={20} />
            </button>
          </div>

          {localError && (
            <div className="mb-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-600 dark:bg-red-900/20 dark:border-red-800 dark:text-red-400">
              {localError}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <ItemFormFields
              formData={formData}
              onChange={(name, value) => handleChange({ target: { name, value } })}
              onChangeFields={handleFieldChange}
              onChangeCustomFields={(cfs) =>
                setFormData((prev) => ({ ...prev, customFields: cfs }))
              }
              showFolderSelect={false}
              showTypeSelector={false}
              isTypeDisabled={true}
              isEdit={true}
              showConfirmPassword={false}
              passwordFieldName="encryptedPassword"
              noteFieldName="encryptedNote"
            />

            <div className="flex justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-700">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 text-sm font-medium transition dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold shadow-sm transition disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      </ModalBackdrop>
    </ModalPortal>
  );
}

export default EditSharedItemModal;
