import { useEffect, useRef, useState } from 'react';
import { UploadIcon, XIcon, FileTextIcon } from 'lucide-react';
import { guestApi, type Guest } from '../../services/api';
import { toastError } from '../../lib/toast';

const MAX_MB = 10;

/** Uploads the picked ID after the guest exists. A failed upload never loses the guest. */
export async function attachIdDocument(guest: Guest, file: File | null): Promise<Guest> {
  if (!file) return guest;
  try {
    const { guest: updated } = await guestApi.uploadDocument(guest._id, file);
    return updated;
  } catch (err: any) {
    toastError(`Guest saved, but the ID upload failed: ${err.message ?? 'unknown error'}. Add it from Guest Management.`);
    return guest;
  }
}

interface Props {
  file: File | null;
  onChange: (file: File | null) => void;
}

const IdDocumentPicker = ({ file, onChange }: Props) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!file || !file.type.startsWith('image/')) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (f.size > MAX_MB * 1024 * 1024) { setError(`File is larger than ${MAX_MB} MB.`); return; }
    setError('');
    onChange(f);
  };

  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">ID document <span className="font-normal text-gray-500 dark:text-gray-400">(passport, licence or ID card — optional)</span></label>
      <input ref={inputRef} type="file" accept=".jpg,.jpeg,.png,.gif,.pdf" className="hidden"
        onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      {file ? (
        <div className="flex items-center gap-3 p-2 border border-gray-200 dark:border-gray-600 rounded-md">
          {preview
            ? <img src={preview} alt="ID preview" className="w-16 h-12 object-cover rounded" />
            : <div className="w-16 h-12 rounded bg-gray-100 dark:bg-gray-700 flex items-center justify-center"><FileTextIcon className="w-5 h-5 text-gray-500 dark:text-gray-400" /></div>}
          <div className="min-w-0 flex-1">
            <p className="text-sm text-gray-800 dark:text-gray-200 truncate">{file.name}</p>
            <p className="text-xs text-gray-600 dark:text-gray-400">{(file.size / 1024).toFixed(0)} KB</p>
          </div>
          <button type="button" onClick={() => onChange(null)} aria-label="Remove ID document" className="p-1 text-gray-500 dark:text-gray-400 hover:text-red-500"><XIcon className="w-4 h-4" /></button>
        </div>
      ) : (
        <button type="button" onClick={() => inputRef.current?.click()}
          className="w-full flex items-center justify-center gap-2 px-3 py-3 border border-dashed border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700/50">
          <UploadIcon className="w-4 h-4" />Choose an image or PDF
        </button>
      )}
      {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
    </div>
  );
};

export default IdDocumentPicker;
