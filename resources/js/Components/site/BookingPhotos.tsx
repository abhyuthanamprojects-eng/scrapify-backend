import { useEffect, useState } from 'react';
import { Check, ImagePlus } from 'lucide-react';

const accept = 'image/jpeg,image/png,image/webp';

function Thumbnail({ file, alt }: { file: File; alt: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => { const next = URL.createObjectURL(file); setUrl(next); return () => URL.revokeObjectURL(next); }, [file]);
  return url ? <img src={url} alt={alt} className="h-full w-full object-cover" /> : null;
}

export function BookingPhotos({ proof, setProof, labels }: {
  proof: Record<string, File>;
  setProof: (next: Record<string, File>) => void;
  labels: string[];
}) {
  return <div className="mt-6 space-y-8">
    <div><div className="flex flex-wrap items-baseline justify-between gap-2"><div><h3 className="font-bold text-navy">Four required photos</h3><p className="mt-1 text-sm text-muted-foreground">Add front, back, top and bottom views. JPG, PNG or WebP, up to 5 MB each.</p></div><span className="text-xs font-semibold text-primary-deep">{labels.filter(label => proof[label.toLowerCase().trim()]).length} / {labels.length} added</span></div><div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">{labels.map(label => { const key = label.toLowerCase().trim(); const file = proof[key]; return <div key={label} className="overflow-hidden rounded-2xl border border-border bg-background"><label className="block cursor-pointer focus-within:ring-2 focus-within:ring-primary/40"><div className="relative flex aspect-[4/3] items-center justify-center bg-secondary/50">{file ? <Thumbnail file={file} alt={`${label} view`} /> : <ImagePlus className="h-6 w-6 text-primary-deep/60" />}{file && <span className="absolute right-2 top-2 rounded-full bg-primary p-1 text-primary-foreground"><Check className="h-3 w-3" /></span>}</div><div className="p-3"><p className="text-sm font-semibold capitalize text-navy">{label} view <span className="text-primary-deep">*</span></p><p className="mt-1 text-xs text-muted-foreground">{file ? 'Tap to replace' : 'Add photo'}</p></div><input className="sr-only" aria-label={`Add ${label} photo`} type="file" accept={accept} onChange={e => { const next = e.target.files?.[0]; if (next) setProof({ ...proof, [key]: next }); e.target.value = ''; }} /></label></div>; })}</div></div>
  </div>;
}
