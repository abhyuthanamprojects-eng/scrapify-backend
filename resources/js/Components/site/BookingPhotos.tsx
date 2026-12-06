import { useEffect, useState } from 'react';
import { Camera, Check, ImagePlus, Images, Trash2, Upload } from 'lucide-react';

const accept = 'image/jpeg,image/png,image/webp';

function Thumbnail({ file, alt }: { file: File; alt: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => { const next = URL.createObjectURL(file); setUrl(next); return () => URL.revokeObjectURL(next); }, [file]);
  return url ? <img src={url} alt={alt} className="h-full w-full object-cover" /> : null;
}

export function BookingPhotos({ photos, setPhotos, proof, setProof, labels }: {
  photos: File[];
  setPhotos: (next: File[]) => void;
  proof: Record<string, File>;
  setProof: (next: Record<string, File>) => void;
  labels: string[];
}) {
  const [photoNotice, setPhotoNotice] = useState('');
  const addPhotos = (files: FileList | null) => {
    if (!files) return;
    const next = [...photos, ...Array.from(files)];
    setPhotos(next.slice(0, 3));
    setPhotoNotice(next.length > 3 ? 'Reference photos are limited to 3. The extra photos were not added.' : '');
  };
  return <div className="mt-6 space-y-8">
    <div className="rounded-2xl border border-dashed border-primary/40 bg-primary/5 p-6 text-center sm:p-8">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-card text-primary-deep shadow-sm"><Images className="h-6 w-6" /></div>
      <h3 className="mt-4 font-bold text-navy">Show us what you’re recycling</h3>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">Add 2–3 clear reference photos. Each photo can be up to 5 MB.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-3">
        <label className={`inline-flex items-center gap-2 rounded-full bg-primary px-5 py-3 text-sm font-bold text-primary-foreground focus-within:ring-2 focus-within:ring-primary/40 ${photos.length >= 3 ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}><Upload className="h-4 w-4" /> Upload photos<input disabled={photos.length >= 3} className="sr-only" type="file" accept={accept} multiple onChange={e => { addPhotos(e.target.files); e.target.value = ''; }} /></label>
        <label className={`inline-flex items-center gap-2 rounded-full border border-primary/30 bg-card px-5 py-3 text-sm font-semibold text-primary-deep focus-within:ring-2 focus-within:ring-primary/40 ${photos.length >= 3 ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}><Camera className="h-4 w-4" /> Take a photo<input disabled={photos.length >= 3} className="sr-only" type="file" accept={accept} capture="environment" onChange={e => { addPhotos(e.target.files); e.target.value = ''; }} /></label>
      </div><p className="mt-3 text-xs text-muted-foreground">JPG, PNG or WebP · Camera opens on supported devices</p>
    </div>
    {photos.length > 0 && <div><div className="flex items-center justify-between"><h3 className="font-bold text-navy">Reference photos (2–3 required)</h3><span className="text-sm text-muted-foreground">{photos.length} / 3</span></div>{photoNotice && <p className="mt-2 text-sm text-amber-700" role="status">{photoNotice}</p>}<div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">{photos.map((file, index) => <div key={`${file.name}-${file.lastModified}-${index}`} className="relative overflow-hidden rounded-xl border border-border bg-secondary"><div className="aspect-square"><Thumbnail file={file} alt={`Reference photo ${index + 1}`} /></div><button type="button" aria-label={`Remove reference photo ${index + 1}`} onClick={() => { setPhotos(photos.filter((_, i) => i !== index)); setPhotoNotice(''); }} className="absolute right-2 top-2 rounded-full bg-card p-2 text-navy shadow-sm"><Trash2 className="h-4 w-4" /></button></div>)}</div></div>}
    {labels.length > 0 && <div><div className="flex flex-wrap items-baseline justify-between gap-2"><div><h3 className="font-bold text-navy">Photos from each side</h3><p className="mt-1 text-sm text-muted-foreground">Add the required views so our team can assess your items.</p></div><span className="text-xs font-semibold text-primary-deep">{labels.filter(label => proof[label.toLowerCase().trim()]).length} / {labels.length} added</span></div><div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">{labels.map(label => { const key = label.toLowerCase().trim(); const file = proof[key]; return <div key={label} className="overflow-hidden rounded-2xl border border-border bg-background"><label className="block cursor-pointer focus-within:ring-2 focus-within:ring-primary/40"><div className="relative flex aspect-[4/3] items-center justify-center bg-secondary/50">{file ? <Thumbnail file={file} alt={`${label} view`} /> : <ImagePlus className="h-6 w-6 text-primary-deep/60" />}{file && <span className="absolute right-2 top-2 rounded-full bg-primary p-1 text-primary-foreground"><Check className="h-3 w-3" /></span>}</div><div className="p-3"><p className="text-sm font-semibold capitalize text-navy">{label} view <span className="text-primary-deep">*</span></p><p className="mt-1 text-xs text-muted-foreground">{file ? 'Tap to replace' : 'Add photo'}</p></div><input className="sr-only" aria-label={`Add ${label} proof photo`} type="file" accept={accept} capture="environment" onChange={e => { const next = e.target.files?.[0]; if (next) setProof({ ...proof, [key]: next }); e.target.value = ''; }} /></label></div>; })}</div></div>}
  </div>;
}
