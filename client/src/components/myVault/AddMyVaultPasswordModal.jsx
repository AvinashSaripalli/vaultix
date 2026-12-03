import { useEffect, useMemo, useState } from 'react';
import { KeyRound, Lock, X, Eye, EyeOff, FolderDown, Sparkles } from 'lucide-react';
import { useSelector } from 'react-redux';
import ModalPortal, { ModalBackdrop } from '../common/ModalPortal';
import ItemFormFields from '../common/ItemFormFields';
import {
  encryptText,
  encryptFields,
  generateItemAesKey,
  encryptValueWithAesKey,
  encryptFieldsWithAesKey,
} from '../../utils/crypto';
import { getWrapRecipients, wrapItemKeysForUsers } from '../../utils/keyWrapping';
import { generatePassword } from '../../utils/passwordGenerator';
import { estimateStrength, checkBreachedPassword } from '../../utils/breachCheck';
import { isPasswordAtRisk } from '../../utils/passwordRisk';
import { buildDisplayMeta } from '../../utils/displayMeta';
import {
  ITEM_TYPES,
  TYPE_FIELDS,
  emptyTypeFields,
  isSensitiveDefault,
  getTypePlaceholder,
  serializeCustomFields,
  CUSTOM_FIELDS_KEY,
} from '../../utils/itemTypes';
import { luhnCheck, validateExpiry, validateCVV, validatePIN } from '../../utils/cardValidation';

function AddMyVaultPasswordModal({
  open,
  folders,
  selectedFolder,
  parent,
  initialType = 'LOGIN',
  onClose,
  onSubmit,
}) {
  const { user, sessionMasterPassword } = useSelector((state) => state.auth);

  const [formData, setFormData] = useState({
    folderId: '',
    type: initialType,
    parentId: null,
    name: '',
    login: '',
    encryptedPassword: '',
    url: '',
    encryptedNote: '',
    tags: [],
    isSensitive: isSensitiveDefault(initialType),
    fields: emptyTypeFields(initialType),
    customFields: [],
  });
  const [showPassword, setShowPassword] = useState(false);
  const [encrypting, setEncrypting] = useState(false);
  const [masterError, setMasterError] = useState('');
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!open) return;

    const type = parent ? 'LOGIN' : initialType;
    const baseFolder = parent?.folderId || selectedFolder?.id || '';
    const parentTags = Array.isArray(parent?.tags)
      ? parent.tags.map((t) => (typeof t === 'string' ? t : t?.tag?.name)).filter(Boolean)
      : [];

    setFormData({
      folderId: baseFolder,
      type,
      parentId: parent?.id || null,
      name: parent?.name || '',
      login: '',
      encryptedPassword: '',
      url: parent?.url || '',
      encryptedNote: '',
      tags: parentTags,
      isSensitive: isSensitiveDefault(type),
      fields: emptyTypeFields(type),
      customFields: [],
    });
    setShowPassword(false);
    setMasterError('');
    setFormError('');
  }, [open, parent, selectedFolder, initialType]);

  const fieldsValidationMessage = useMemo(() => {
    const type = formData.type;
    if (type === 'LOGIN' || type === 'SECURE_NOTE') return '';
    const f = formData.fields || {};
    const requiredDefs = (TYPE_FIELDS[type] || []).filter((field) => field.required);
    const missing = requiredDefs.filter((field) => !String(f[field.key] || '').trim());
    if (missing.length > 0) {
      return `Required fields missing: ${missing.map((m) => m.label).join(', ')}`;
    }
    if (type === 'CARD') {
      if (!luhnCheck(f.cardNumber)) return 'Please enter a valid card number';
      const exp = validateExpiry(f.expiry);
      if (!exp.valid) return exp.message;
      const cvv = validateCVV(f.cvv);
      if (!cvv.valid) return cvv.message;
      if (f.pin) {
        const pin = validatePIN(f.pin);
        if (!pin.valid) return pin.message;
      }
    }
    return '';
  }, [formData.type, formData.fields]);

  if (!open) return null;

  const inputClass =
    'w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 transition dark:bg-slate-700 dark:text-slate-100 dark:border-slate-600';

  const updateField = (field, value) => {
    setFormError('');
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const updateTypeField = (key, value) => {
    setFormError('');
    setFormData((prev) => ({
      ...prev,
      fields: { ...prev.fields, [key]: value },
    }));
  };

  const changeType = (type) => {
    setFormError('');
    setFormData((prev) => ({
      ...prev,
      type,
      fields: emptyTypeFields(type),
      isSensitive: isSensitiveDefault(type),
      customFields: [],
    }));
  };

  const handleClose = () => {
    setShowPassword(false);
    setMasterError('');
    setFormError('');
    onClose();
  };

  const handleSubmit = async () => {
    if (!formData.folderId) {
      setFormError('Please select a folder');
      return;
    }

    if (!formData.name.trim()) {
      setFormError('Name is required');
      return;
    }

    if (formData.type === 'LOGIN' && (!formData.login || !formData.encryptedPassword)) {
      setFormError('Login and password are required for a login item');
      return;
    }

    if (fieldsValidationMessage) {
      setFormError(fieldsValidationMessage);
      return;
    }

    if (!sessionMasterPassword) {
      setMasterError('Session expired. Please re-enter your master password.');
      return;
    }

    try {
      setEncrypting(true);
      setMasterError('');
      setFormError('');

      const isLogin = formData.type === 'LOGIN';
      const fieldsPayload = { ...formData.fields };
      if (formData.customFields?.length) {
        fieldsPayload[CUSTOM_FIELDS_KEY] = serializeCustomFields(formData.customFields);
      }

      // Approach 1: Hybrid AES item key with RSA escrow wrapping
      let encryptedPassword = '';
      let encryptedNote = '';
      let encryptedFields = '';
      let wrappedKeys = null;

      try {
        const { aesKeyJwk } = await generateItemAesKey();
        if (aesKeyJwk) {
          encryptedPassword = isLogin && formData.encryptedPassword
            ? await encryptValueWithAesKey(formData.encryptedPassword, aesKeyJwk)
            : '';
          encryptedNote = formData.encryptedNote
            ? await encryptValueWithAesKey(formData.encryptedNote, aesKeyJwk)
            : '';
          encryptedFields = await encryptFieldsWithAesKey(fieldsPayload, aesKeyJwk);

          // Get recipients: returns user.id + all active Super Admins for escrow
          const recipientIds = await getWrapRecipients(formData.folderId, user?.id);
          wrappedKeys = await wrapItemKeysForUsers(aesKeyJwk, recipientIds);
        }
      } catch (keyErr) {
        console.warn('Escrow key wrapping failed, falling back to master password:', keyErr);
      }

      // Fallback to symmetric PBKDF2 if wrapping didn't produce keys
      if (!wrappedKeys || Object.keys(wrappedKeys).length === 0) {
        encryptedPassword = isLogin
          ? await encryptText(formData.encryptedPassword, sessionMasterPassword, user?.encryptionSalt)
          : '';
        encryptedNote = formData.encryptedNote
          ? await encryptText(formData.encryptedNote, sessionMasterPassword, user?.encryptionSalt)
          : '';
        encryptedFields = await encryptFields(
          fieldsPayload,
          sessionMasterPassword,
          user?.encryptionSalt
        );
        wrappedKeys = null;
      }

      const strengthScore = isLogin ? estimateStrength(formData.encryptedPassword) : 0;

      const atRisk = isLogin
        ? ((await checkBreachedPassword(formData.encryptedPassword)).breached) ||
          isPasswordAtRisk(formData.encryptedPassword)
        : false;

      const payload = {
        folderId: formData.folderId,
        parentId: formData.parentId,
        type: formData.type,
        name: formData.name.trim(),
        login: isLogin ? formData.login : '',
        url: isLogin ? formData.url : '',
        encryptedPassword,
        encryptedNote,
        encryptedFields,
        displayMeta: buildDisplayMeta(formData.type, fieldsPayload, formData.login),
        wrappedKeys,
        tags: formData.tags,
        isSensitive: formData.isSensitive,
        strengthScore,
        isWeak: isLogin ? strengthScore <= 2 : false,
        isOld: false,
        isAtRisk: atRisk,
        rawPassword: formData.encryptedPassword,
        rawFields: fieldsPayload,
        rawNote: formData.encryptedNote,
      };

      onSubmit(payload);
      setShowPassword(false);
    } catch {
      setMasterError('Encryption failed. Please re-enter your master password.');
    } finally {
      setEncrypting(false);
    }
  };

  return (
    <ModalPortal open={open} onClose={handleClose} closeOnEscape={false}>
      <ModalBackdrop onClose={handleClose} disableBackdropClick={true}>
        <div
          className="w-full max-w-2xl bg-white rounded-2xl p-6 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto dark:bg-slate-800 dark:border-slate-700 my-auto"
          onClick={(e) => e.stopPropagation()}
        >
        <div className="flex items-center justify-between mb-5">
          <div>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
              {parent ? `Add Login to ${parent.name}` : 'Add Item'}
            </h2>
            <p className="text-sm text-slate-500 mt-1 dark:text-slate-400">
              {parent
                ? `Add another account credential for ${parent.name} in Personal Vault`
                : 'Add a login, card, bank account, secure note, or secret to Personal Vault'}
            </p>
          </div>
          <button
            onClick={handleClose}
            className="h-9 w-9 rounded-lg hover:bg-slate-100 flex items-center justify-center dark:hover:bg-slate-700"
          >
            <X size={19} className="text-slate-500 dark:text-slate-400" />
          </button>
        </div>

        <div className="space-y-4">
          <ItemFormFields
            formData={formData}
            onChange={(field, val) => updateField(field, val)}
            onChangeType={changeType}
            onChangeFields={updateTypeField}
            onChangeCustomFields={(fields) => updateField('customFields', fields)}
            folders={folders}
            showFolderSelect={!parent}
            showConfirmPassword={false}
            passwordFieldName="encryptedPassword"
            noteFieldName="encryptedNote"
            inputClass={inputClass}
          />

          {formError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 dark:border-red-800 dark:bg-red-900/20">
              <p className="text-sm text-red-600 dark:text-red-400">{formError}</p>
            </div>
          )}

          {masterError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 dark:border-red-800 dark:bg-red-900/20">
              <p className="text-sm text-red-600 dark:text-red-400">{masterError}</p>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              onClick={handleClose}
              className="px-5 py-2.5 rounded-lg border border-slate-300 text-slate-700 text-sm hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              onClick={handleSubmit}
              disabled={encrypting}
              className="px-5 py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60 flex items-center gap-2"
            >
              {encrypting ? (
                <><Lock size={16} className="animate-spin" /> Encrypting...</>
              ) : (
                <><KeyRound size={16} /> Save Item</>
              )}
            </button>
          </div>
        </div>
      </div>
      </ModalBackdrop>
    </ModalPortal>
  );
}

export default AddMyVaultPasswordModal;
