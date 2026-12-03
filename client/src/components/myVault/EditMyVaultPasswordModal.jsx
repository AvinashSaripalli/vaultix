import { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, X, Sparkles } from 'lucide-react';
import { useSelector } from 'react-redux';
import ModalPortal, { ModalBackdrop } from '../common/ModalPortal';
import ItemFormFields from '../common/ItemFormFields';
import { generatePassword } from '../../utils/passwordGenerator';
import {
  decryptText,
  encryptText,
  decryptFields,
  encryptFields,
  isEncryptedFormat,
  unwrapItemKey,
  decryptTextWithAesKey,
  decryptFieldsWithAesKey,
  generateItemAesKey,
  encryptValueWithAesKey,
  encryptFieldsWithAesKey,
} from '../../utils/crypto';
import { getWrapRecipients, wrapItemKeysForUsers } from '../../utils/keyWrapping';
import { estimateStrength, checkBreachedPassword } from '../../utils/breachCheck';
import { isPasswordOld, isPasswordAtRisk } from '../../utils/passwordRisk';
import { buildDisplayMeta } from '../../utils/displayMeta';
import {
  ITEM_TYPES,
  TYPE_FIELDS,
  getTypePlaceholder,
  emptyTypeFields,
  isSensitiveDefault,
  serializeCustomFields,
  parseCustomFields,
  CUSTOM_FIELDS_KEY,
  getItemTypeMeta,
} from '../../utils/itemTypes';
import { luhnCheck, validateExpiry, validateCVV, validatePIN } from '../../utils/cardValidation';

function EditMyVaultPasswordModal({
  open,
  password,
  folders,
  onClose,
  onSubmit,
}) {
  const { user, sessionMasterPassword, sessionRsaPrivateKey } = useSelector((state) => state.auth);

  const [formData, setFormData] = useState({
    folderId: '',
    type: 'LOGIN',
    parentId: null,
    name: '',
    login: '',
    encryptedPassword: '',
    url: '',
    encryptedNote: '',
    tags: [],
    isSensitive: false,
    fields: {},
    customFields: [],
  });

  const [showPassword, setShowPassword] = useState(false);
  const [decrypting, setDecrypting] = useState(false);
  const [decryptError, setDecryptError] = useState('');

  useEffect(() => {
    if (!password) return;

    setDecryptError('');

    const base = {
      folderId: password.folderId || '',
      type: password.type || 'LOGIN',
      parentId: password.parentId || null,
      name: password.name || '',
      login: password.login || '',
      url: password.url || '',
      tags: password.tags?.map((item) => item.tag?.name).filter(Boolean) || [],
      isSensitive: password.isSensitive || false,
      customFields: [],
    };

    if (!sessionMasterPassword) {
      setFormData({
        ...base,
        encryptedPassword: '',
        encryptedNote: '',
        fields: {},
      });
      setDecryptError('Session expired. Re-enter your master password to access encrypted fields, or type new values below.');
      return;
    }

    const initForm = async () => {
      setDecrypting(true);

      try {
        let plainPassword = '';
        let plainNote = '';
        let plainFields = {};

        // 1. Try unwrapping via RSA private key if myWrappedKey is present
        if (password.myWrappedKey && sessionRsaPrivateKey) {
          try {
            const aesKeyJwk = await unwrapItemKey(password.myWrappedKey, sessionRsaPrivateKey);
            if (aesKeyJwk) {
              plainPassword = password.encryptedPassword
                ? await decryptTextWithAesKey(password.encryptedPassword, aesKeyJwk)
                : '';
              plainNote = password.encryptedNote
                ? await decryptTextWithAesKey(password.encryptedNote, aesKeyJwk)
                : '';
              plainFields = password.encryptedFields
                ? (await decryptFieldsWithAesKey(password.encryptedFields, aesKeyJwk)) || {}
                : {};
            }
          } catch (wrapErr) {
            console.warn('Wrapped key unwrap failed, trying master password:', wrapErr);
          }
        }

        // 2. Fallback to master password if fields are still empty
        if (!plainPassword && !plainNote && Object.keys(plainFields).length === 0 && sessionMasterPassword) {
          const isEncryptedPw = isEncryptedFormat(password.encryptedPassword);
          plainPassword = isEncryptedPw
            ? await decryptText(password.encryptedPassword, sessionMasterPassword, user?.encryptionSalt)
            : password.encryptedPassword || '';

          plainNote = password.encryptedNote && isEncryptedFormat(password.encryptedNote)
            ? await decryptText(password.encryptedNote, sessionMasterPassword, user?.encryptionSalt)
            : password.encryptedNote || '';

          plainFields = password.encryptedFields
            ? (await decryptFields(password.encryptedFields, sessionMasterPassword, user?.encryptionSalt)) || {}
            : {};
        }

        const { [CUSTOM_FIELDS_KEY]: customRaw, ...typedFields } = plainFields;

        setFormData({
          ...base,
          encryptedPassword: plainPassword,
          encryptedNote: plainNote,
          fields: typedFields,
          customFields: parseCustomFields(customRaw),
        });
      } catch {
        setFormData({
          ...base,
          encryptedPassword: '',
          encryptedNote: '',
          fields: {},
          customFields: [],
        });
        setDecryptError('Could not decrypt. Your session may have expired. Type new values below.');
      } finally {
        setDecrypting(false);
      }
    };

    initForm();

    setShowPassword(false);
  }, [password, sessionMasterPassword, user?.encryptionSalt]);

  if (!open) return null;

  const inputClass =
    'w-full border border-slate-300 rounded-lg px-4 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 dark:bg-slate-700 dark:text-slate-100 dark:border-slate-600';

  const updateField = (field, value) => {
    setFormData((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const updateTypeField = (key, value) => {
    setFormData((prev) => ({
      ...prev,
      fields: { ...prev.fields, [key]: value },
    }));
  };

  const handleTypeChange = (typeOrEvent) => {
    const nextType =
      typeof typeOrEvent === 'string' ? typeOrEvent : typeOrEvent?.target?.value;
    if (!nextType) return;
    setDecryptError('');
    setFormData((prev) => ({
      ...prev,
      type: nextType,
      fields: emptyTypeFields(nextType),
      isSensitive: prev.isSensitive || isSensitiveDefault(nextType),
      customFields: [],
    }));
  };

  const handleClose = () => {
    setShowPassword(false);
    onClose();
  };

  const handleSubmit = async () => {
    if (!formData.name.trim()) {
      setDecryptError('Name is required');
      return;
    }

    if (formData.type === 'LOGIN' && (!formData.login || !formData.encryptedPassword)) {
      setDecryptError('Login and password are required for a login item');
      return;
    }

    if (formData.type !== 'LOGIN' && formData.type !== 'SECURE_NOTE') {
      const f = formData.fields || {};
      const requiredDefs = (TYPE_FIELDS[formData.type] || []).filter((field) => field.required);
      const missing = requiredDefs.filter((field) => !String(f[field.key] || '').trim());
      if (missing.length > 0) {
        setDecryptError(`Required fields missing: ${missing.map((m) => m.label).join(', ')}`);
        return;
      }
      if (formData.type === 'CARD') {
        if (!luhnCheck(f.cardNumber)) {
          setDecryptError('Please enter a valid card number');
          return;
        }
        const exp = validateExpiry(f.expiry);
        if (!exp.valid) {
          setDecryptError(exp.message);
          return;
        }
        const cvv = validateCVV(f.cvv);
        if (!cvv.valid) {
          setDecryptError(cvv.message);
          return;
        }
        if (f.pin) {
          const pin = validatePIN(f.pin);
          if (!pin.valid) {
            setDecryptError(pin.message);
            return;
          }
        }
      }
    }

    if (!sessionMasterPassword) {
      setDecryptError('Session expired. Please re-enter your master password.');
      return;
    }

    try {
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
            : formData.encryptedPassword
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
          : formData.encryptedPassword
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

      onSubmit({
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
        isOld: isLogin ? isPasswordOld(password.lastUpdatedAt, password.createdAt) : false,
        isAtRisk: atRisk,
        rawPassword: formData.encryptedPassword,
        rawFields: fieldsPayload,
        rawNote: formData.encryptedNote,
      });

      setShowPassword(false);
    } catch {
      setDecryptError('Encryption failed. Please try again.');
    }
  };

  return (
    <ModalPortal open={open} onClose={handleClose} closeOnEscape={false}>
      <ModalBackdrop onClose={handleClose} disableBackdropClick={true}>
        <div
          className="w-full max-w-2xl bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-6 max-h-[90vh] overflow-y-auto my-auto"
          onClick={(e) => e.stopPropagation()}
        >
        <div className="flex items-center justify-between mb-5">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
                Edit Item
              </h2>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                {getItemTypeMeta(formData.type || 'LOGIN')?.label || 'Login'}
              </span>
            </div>

            <p className="text-sm text-slate-500 mt-1 dark:text-slate-400">
              Update details for &ldquo;{formData.name || 'item'}&rdquo; in Personal Vault
            </p>
          </div>

          <button
            onClick={handleClose}
            className="h-9 w-9 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:bg-slate-700 dark:text-slate-400 dark:hover:text-slate-100"
          >
            <X size={20} />
          </button>
        </div>

        {decrypting && (
          <div className="mb-4 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3 dark:border-indigo-800 dark:bg-indigo-900/20">
            <p className="text-sm text-indigo-600 dark:text-indigo-400">Decrypting item…</p>
          </div>
        )}

        {decryptError && (
          <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 dark:border-amber-800 dark:bg-amber-900/20">
            <p className="text-sm text-amber-700 dark:text-amber-400">{decryptError}</p>
          </div>
        )}

        <div className="space-y-4">
          <ItemFormFields
            formData={formData}
            onChange={(field, val) => updateField(field, val)}
            onChangeType={handleTypeChange}
            onChangeFields={updateTypeField}
            onChangeCustomFields={(fields) => updateField('customFields', fields)}
            folders={folders}
            showFolderSelect={true}
            showTypeSelector={false}
            isEdit={true}
            showConfirmPassword={false}
            passwordFieldName="encryptedPassword"
            noteFieldName="encryptedNote"
            inputClass={inputClass}
          />

          <div className="flex justify-end gap-3 pt-2">
            <button
              onClick={handleClose}
              className="px-5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              Cancel
            </button>

            <button
              onClick={handleSubmit}
              disabled={decrypting}
              className="px-5 py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-semibold flex items-center gap-2 hover:bg-indigo-700 disabled:opacity-60"
            >
              {decrypting ? <>&#9889; Processing…</> : <><KeyRound size={16} /> Save Changes</>}
            </button>
          </div>
        </div>
      </div>
      </ModalBackdrop>
    </ModalPortal>
  );
}

export default EditMyVaultPasswordModal;
