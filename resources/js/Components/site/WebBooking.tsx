import { useEffect, useRef, useState } from 'react';
import { StoreBadges } from './StoreBadges';
import { BookingSelect } from './BookingSelect';
import { BookingPhotos } from './BookingPhotos';

type Option = { id: number; name: string };
type Attribute = Option & { required: boolean; options: Option[] };
type Category = Option & { type_id: number; parent_id: number | null; image: string | null; pricing_type: string; base_price: number | null; attributes: Attribute[]; children: Category[] };
type Data = { types: (Option & { image: string | null })[]; categories: Category[]; cities: Option[]; proof_labels: string[] };
type Item = { category: Category; quantity: string; quantityMode?: 'custom'; attributes: Record<number, string> };
type SavedAddress = { id: number; title: string | null; address_line_1: string; pincode: string; city_id: number };
type Payment = { id: number; type: 'upi' | 'bank'; label: string };
type Slot = { id: number; label: string; available: boolean };
const steps = ['Scrap', 'Photos', 'Mobile', 'Pickup', 'Payout', 'Review'];
const draftKey = 'scrapify-booking-draft-v1';

const field = 'w-full rounded-xl border border-border bg-background px-4 py-3 text-foreground';
const button = 'rounded-full bg-primary px-5 py-3 font-bold text-primary-foreground disabled:opacity-50';

function QuantityField({ item, fieldClass, onChange }: { item: Item; fieldClass: string; onChange: (quantity: string, mode: 'preset' | 'custom') => void }) {
  const wholeUnits = item.category.pricing_type !== 'per_kg';
  const presets = Array.from({ length: 10 }, (_, index) => String(index + 1));
  const isPreset = presets.includes(item.quantity);
  // A custom field must only appear after the user explicitly chooses
  // "Other / custom". Never infer it from a leftover numeric draft value.
  const isCustom = item.quantityMode === 'custom';
  const selectValue = isPreset ? item.quantity : isCustom ? 'custom' : '';

  return <div className="mt-1">
    <BookingSelect className={fieldClass} aria-label={`${item.category.name} quantity preset`} value={selectValue} onChange={e => {
      if (e.target.value === 'custom') {
        onChange('', 'custom');
        return;
      }
      onChange(e.target.value, 'preset');
    }}>
      <option value="">Select quantity</option>
      {presets.map(value => <option key={value} value={value}>{value} {wholeUnits ? 'piece' : 'kg'}{value === '1' ? '' : 's'}</option>)}
      <option value="custom">Other / custom</option>
    </BookingSelect>
    {selectValue === 'custom' && <input required autoFocus type="number" min={wholeUnits ? '1' : '0.1'} step={wholeUnits ? '1' : '0.1'} inputMode={wholeUnits ? 'numeric' : 'decimal'} placeholder={wholeUnits ? 'Enter pieces' : 'Enter weight in kg'} className={`${fieldClass} mt-2`} value={item.quantity} onChange={e => onChange(e.target.value, 'custom')} />}
  </div>;
}

async function post(path: string, body: FormData | Record<string, unknown>) {
  const csrf = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content ?? '';
  const multipart = body instanceof FormData;
  const response = await fetch(`/web-pickup/${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-TOKEN': csrf, Accept: 'application/json', ...(multipart ? {} : { 'Content-Type': 'application/json' }) }, body: multipart ? body : JSON.stringify(body) });
  const data = await response.json().catch(() => { throw new Error(response.status === 413 ? 'Photos are too large for the server. Please use smaller images.' : 'Upload failed. Please try again without refreshing.'); });
  if (!response.ok) {
    const errors = data.errors ?? data.data?.errors;
    const details = errors && typeof errors === 'object' ? Object.values(errors).flat().filter(v => typeof v === 'string').join(' ') : '';
    throw new Error(details || data.message || 'Something went wrong. Please try again.');
  }
  return data;
}

export function WebBooking() {
  const [data, setData] = useState<Data | null>(null);
  const [type, setType] = useState<number | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [name, setName] = useState(''); const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState(''); const [sent, setSent] = useState(false); const [verified, setVerified] = useState(false);
  const [address, setAddress] = useState(''); const [city, setCity] = useState(''); const [pincode, setPincode] = useState('');
  const [date, setDate] = useState(''); const [time, setTime] = useState('10:00');
  const [addresses, setAddresses] = useState<SavedAddress[]>([]); const [savedAddress, setSavedAddress] = useState('');
  const [payments, setPayments] = useState<Payment[]>([]); const [savedPayment, setSavedPayment] = useState('');
  const [payout, setPayout] = useState<'upi' | 'bank'>('upi'); const [upi, setUpi] = useState('');
  const [bank, setBank] = useState(''); const [account, setAccount] = useState(''); const [ifsc, setIfsc] = useState(''); const [holder, setHolder] = useState('');
  const [slots, setSlots] = useState<Slot[]>([]); const [slotsLoading, setSlotsLoading] = useState(false);
  const [locationAvailable, setLocationAvailable] = useState<boolean | null>(null);
  const [proof, setProof] = useState<Record<string, File>>({});
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [booking, setBooking] = useState('');
  const [estimate, setEstimate] = useState<{ can_book: boolean; basket_value: number; pickup_charge: number; minimum_required_balance: number; message: string } | null>(null);
  const [step, setStep] = useState(0);
  const [showCategories, setShowCategories] = useState(true);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const itemsVersion = JSON.stringify(items.map(i => [i.category.id, i.quantity, i.attributes]));
  const categoryChoices = type
    ? (data?.categories.filter(category => category.type_id === type).flatMap(category => category.children.length ? category.children : [category]) ?? [])
    : [];
  const currentItemsVersion = useRef(itemsVersion);
  currentItemsVersion.current = itemsVersion;

  useEffect(() => { fetch('/web-pickup/options', { headers: { Accept: 'application/json' } }).then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(setData).catch(() => setError('Could not load booking options. Please refresh and try again.')); }, []);
  useEffect(() => {
    if (!data || draftLoaded) return;
    try {
      const raw = sessionStorage.getItem(draftKey);
      const draft = raw ? JSON.parse(raw) : null;
      if (draft && Array.isArray(draft.items)) {
        setItems(draft.items.flatMap((entry: { id: number; quantity: string; quantityMode?: 'custom'; attributes: Record<number, string> }) => {
          const category = data.categories.find(c => c.id === entry.id);
          return category ? [{ category, quantity: String(entry.quantity || ''), quantityMode: entry.quantityMode, attributes: entry.attributes || {} }] : [];
        }));
        if (typeof draft.date === 'string') setDate(draft.date);
      }
    } catch { /* Browser storage can be disabled or cleared. */ }
    setDraftLoaded(true);
  }, [data, draftLoaded]);
  useEffect(() => {
    if (!draftLoaded || booking) return;
    try { sessionStorage.setItem(draftKey, JSON.stringify({ items: items.map(i => ({ id: i.category.id, quantity: i.quantity, quantityMode: i.quantityMode, attributes: i.attributes })), date })); } catch { /* Booking still works without browser storage. */ }
  }, [items, date, draftLoaded, booking]);
  useEffect(() => { setEstimate(null); }, [items]);
  useEffect(() => { setLocationAvailable(null); }, [address, city, pincode, savedAddress]);
  useEffect(() => {
    if (!date) { setSlots([]); return; }
    const controller = new AbortController(); setSlotsLoading(true); setTime('');
    const params = new URLSearchParams({ date }); if (city) params.set('city_id', city); if (pincode) params.set('pincode', pincode);
    fetch(`/api/pickup-slots?${params}`, { signal: controller.signal, headers: { Accept: 'application/json' } })
      .then(r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(result => setSlots(result.data?.slots || []))
      .catch(e => { if (e.name !== 'AbortError') { setSlots([]); setError('Could not load pickup slots. Please try another date.'); } })
      .finally(() => { if (!controller.signal.aborted) setSlotsLoading(false); });
    return () => controller.abort();
  }, [date, city, pincode]);
  const run = async (fn: () => Promise<void>) => { setError(''); setBusy(true); try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Please try again.'); } finally { setBusy(false); } };
  const toggle = (category: Category) => setItems(current => current.some(i => i.category.id === category.id) ? current.filter(i => i.category.id !== category.id) : [...current, { category, quantity: '', attributes: {} }]);
  const update = (id: number, change: Partial<Item>) => setItems(current => current.map(i => i.category.id === id ? { ...i, ...change } : i));
  const updateQuantity = (id: number, quantity: string, mode: 'preset' | 'custom') => update(id, { quantity, quantityMode: mode === 'custom' ? 'custom' : undefined });
  const checkLocation = async () => {
    setError(''); setBusy(true);
    try {
      await post('check-location', { pincode, saved_address_id: savedAddress || null });
      setLocationAvailable(true);
      return true;
    } catch (e) {
      setLocationAvailable(false);
      setError(e instanceof Error ? e.message : 'Service is not available at this location yet. Please try a different address or contact support.');
      return false;
    } finally { setBusy(false); }
  };
  const nextStep = async () => {
    setError('');
    if (step === 0 && (!items.length || items.some(i => !i.quantity || Number(i.quantity) <= 0 || (i.category.pricing_type !== 'per_kg' && !Number.isInteger(Number(i.quantity))) || i.category.attributes.some(a => a.required && !i.attributes[a.id])))) return setError('Select at least one item and complete its quantity and required details.');
    if (step === 1 && ['front', 'back', 'top', 'bottom'].some(label => !proof[label])) return setError('Add all four photos: front, back, top and bottom.');
    if (step === 1 && Object.values(proof).some(file => file.size > 5 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))) return setError('Use JPEG, PNG or WebP images up to 5 MB each.');
    if (step === 2 && (!name.trim() || !verified)) return setError('Enter your name and verify your mobile number.');
    if (step === 3 && ((!savedAddress && (!address.trim() || !city || !/^\d{6}$/.test(pincode))) || !date || !time)) return setError('Complete the address, date and available pickup time.');
    if (step === 3 && new Date(`${date}T${time}:00`).getTime() <= Date.now()) return setError('Choose a pickup time in the future.');
    if (step === 3 && !(await checkLocation())) return;
    if (step === 4 && !savedPayment && (payout === 'upi' ? !upi.trim() : !bank.trim() || !account.trim() || !ifsc.trim() || !holder.trim())) return setError('Complete the payout details.');
    setStep(current => Math.min(current + 1, steps.length - 1));
  };
  const checkEstimate = () => run(async () => {
    if (!items.length || items.some(i => !i.quantity || Number(i.quantity) <= 0 || (i.category.pricing_type !== 'per_kg' && !Number.isInteger(Number(i.quantity))) || i.category.attributes.some(a => a.required && !i.attributes[a.id]))) throw new Error('Select at least one item and complete its quantity and required details.');
    const requestedVersion = itemsVersion;
    const payload = items.map(item => ({ category_id: item.category.id, ...(item.category.pricing_type === 'per_kg' ? { weight: Number(item.quantity) } : { quantity: Number(item.quantity) }), attributes: item.category.attributes.flatMap(a => { const value = item.attributes[a.id]; return a.options.some(o => String(o.id) === value) ? [{ attribute_option_id: Number(value) }] : []; }) }));
    const result = await post('eligibility', { items: payload });
    if (currentItemsVersion.current === requestedVersion) setEstimate(result.data);
  });
  const submit = () => run(async () => {
    if (!verified || !items.length || ['front', 'back', 'top', 'bottom'].some(label => !proof[label]) || !estimate?.can_book) throw new Error('Verify your mobile number, add all four photos and check your booking estimate.');
    const form = new FormData();
    if (!time) throw new Error('Select an available pickup time.');
    Object.entries({ name, address, city_id: city, pincode, scheduled_at: `${date} ${time}:00`, payout_method: payout, saved_address_id: savedAddress, saved_payment_id: savedPayment, upi_id: upi, bank_name: bank, account_number: account, ifsc_code: ifsc, account_holder_name: holder }).forEach(([k, v]) => { if (v) form.append(k, v); });
    items.forEach((item, index) => {
      form.append(`items[${index}][category_id]`, String(item.category.id));
      form.append(`items[${index}][${item.category.pricing_type === 'per_kg' ? 'weight' : 'quantity'}]`, item.quantity);
      item.category.attributes.forEach((a, n) => { const v = item.attributes[a.id]; if (!v) return; form.append(`items[${index}][attributes][${n}][attribute_id]`, String(a.id)); const opt = a.options.find(o => String(o.id) === v); if (opt) form.append(`items[${index}][attributes][${n}][attribute_option_id]`, v); form.append(`items[${index}][attributes][${n}][value]`, opt?.name || v); });
    });
    Object.entries(proof).forEach(([label, file]) => form.append(`proof_images[${label}]`, file));
    const result = await post('book', form); try { sessionStorage.removeItem(draftKey); } catch { /* Storage is optional. */ } setBooking(result.booking_code || 'Confirmed');
  });
  return <section id="book" className="bg-secondary/40 py-20 scroll-mt-28"><div className="mx-auto w-[min(1100px,94%)]">
    <div className="text-center"><p className="font-bold uppercase tracking-widest text-primary-deep">Book a pickup</p><h2 className="mt-3 text-3xl font-extrabold text-navy md:text-5xl">Turn your scrap into something good</h2><p className="mt-4 text-muted-foreground">Book here without a password. Track your pickup in the Scrapify app using the same mobile number.</p></div>
    {booking ? <div className="mx-auto mt-10 max-w-xl rounded-3xl bg-card p-8 text-center shadow-card"><h3 className="text-2xl font-bold text-navy">Pickup booked!</h3><p className="mt-3">Your booking reference is <strong>{booking}</strong>.</p><p className="my-5 text-muted-foreground">Download the app and sign in with {phone} to track your pickup.</p><StoreBadges /></div> : <form noValidate className="mt-10 space-y-8 rounded-3xl bg-card p-5 shadow-card md:p-10" onSubmit={async e => { e.preventDefault(); if (step === steps.length - 1) submit(); else if (step === 0 && !estimate) checkEstimate(); else if (step === 0 && !estimate?.can_book) setError(estimate?.message || 'This pickup is not eligible yet.'); else await nextStep(); }}>
      <div><div className="flex items-center justify-between gap-3"><p className="text-sm font-semibold text-primary-deep">Step {step + 1} of {steps.length}</p><span className="text-sm text-muted-foreground">{steps[step]}</span></div><div className="mt-3 flex gap-1.5" aria-label={`Step ${step + 1} of ${steps.length}`} role="progressbar" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={step + 1}>{steps.map((label, index) => <span key={label} className={`h-1.5 flex-1 rounded-full ${index <= step ? 'bg-primary' : 'bg-muted'}`} />)}</div><p className="mt-3 text-xs text-muted-foreground">Your selected items are saved in this browser tab. Photos, contact and payment details are not saved if you refresh.</p></div>
      {error && <div role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{error}</div>}
      <fieldset hidden={step !== 0}><legend className="sr-only">1. Choose your scrap</legend><div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><h3 className="text-xl font-bold text-navy">1. Choose your scrap</h3><p className="mt-2 text-sm text-muted-foreground">Choose a category, then select the items you want collected.</p></div><button type="button" onClick={() => setShowCategories(current => !current)} aria-expanded={showCategories} className="ml-auto inline-flex min-h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-border px-4 py-2 text-sm font-semibold leading-none text-navy transition-[background-color,border-color,transform] duration-180 ease-out hover:border-primary hover:bg-primary/5 active:scale-[0.98]"><span>{showCategories ? 'Hide categories' : 'Show categories'}</span><svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className={`h-4 w-4 shrink-0 stroke-current stroke-[2.25] transition-transform duration-180 ease-out ${showCategories ? 'rotate-180' : ''}`}><path d="m5 7.5 5 5 5-5" strokeLinecap="round" strokeLinejoin="round" /></svg></button></div>
        {showCategories && <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3">{data?.types.map(t => <button type="button" key={t.id} onClick={() => { setType(t.id); setShowCategories(false); }} aria-pressed={type === t.id} className={`rounded-2xl border p-4 text-left font-semibold ${type === t.id ? 'border-primary bg-primary/10' : 'border-border'}`}>{t.image && <img loading="lazy" decoding="async" src={t.image} alt="" className="mb-2 h-16 w-16 object-contain" />}{t.name}</button>)}</div>}
        {type && <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3">{categoryChoices.map(category => { const selected = items.some(i => i.category.id === category.id); return <button type="button" key={category.id} onClick={() => toggle(category)} aria-pressed={selected} className={`group overflow-hidden rounded-2xl border bg-card text-left shadow-sm transition-[background-color,border-color,box-shadow,transform] duration-180 ease-out active:scale-[0.98] ${selected ? 'border-navy bg-navy/[0.03] shadow-md ring-1 ring-navy/10' : 'border-border'}`}><div className={`flex h-28 items-center justify-center p-3 ${selected ? 'bg-navy/[0.06]' : 'bg-primary/5'}`}><img loading="lazy" decoding="async" src={category.image || '/images/new/categories/cat_e_waste.jpg'} alt="" className="h-full w-full object-contain transition-transform duration-180 ease-out group-hover:scale-[1.03]" /></div><div className="p-3"><p className="font-bold text-navy">{category.name}</p><div className="mt-2 flex items-center justify-between gap-2"><span className="text-sm font-semibold text-primary-deep">{category.base_price != null ? `₹${Number(category.base_price).toFixed(0)}${category.pricing_type === 'per_kg' ? '/kg' : '/pc'}` : 'View rate'}</span><span className={`rounded-full px-3 py-1 text-xs font-bold ${selected ? 'bg-navy text-white' : 'bg-primary text-primary-foreground'}`}>{selected ? 'Added' : 'Select'}</span></div></div></button>; })}</div>}
        <div className="mt-5 space-y-4">{items.map(item => <div key={item.category.id} className="rounded-2xl border border-border p-4"><div className="flex items-center justify-between"><strong>{item.category.name}</strong><button type="button" onClick={() => toggle(item.category)} className="text-sm text-primary-deep">Remove</button></div><label className="mt-3 block text-sm">{item.category.pricing_type === 'per_kg' ? 'Approximate weight (kg)' : 'Quantity'}<QuantityField item={item} fieldClass={field} onChange={(quantity, mode) => updateQuantity(item.category.id, quantity, mode)} /></label>{item.category.attributes.map(a => <label key={a.id} className="mt-3 block text-sm">{a.name}{a.required && ' *'}{a.options.length ? <BookingSelect className={`${field} mt-1`} required={a.required} value={item.attributes[a.id] || ''} onChange={e => update(item.category.id, { attributes: { ...item.attributes, [a.id]: e.target.value } })}><option value="">Select {a.name}</option>{a.options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</BookingSelect> : <input className={`${field} mt-1`} required value={item.attributes[a.id] || ''} onChange={e => update(item.category.id, { attributes: { ...item.attributes, [a.id]: e.target.value } })} />}</label>)}</div>)}</div>
      </fieldset>
      <fieldset hidden={step !== 1}><legend className="text-xl font-bold text-navy">2. Add four photos</legend><p className="mt-2 text-sm text-muted-foreground">Clear photos help our team prepare for your pickup.</p><BookingPhotos proof={proof} setProof={setProof} labels={['front', 'back', 'top', 'bottom']} /></fieldset>
      <fieldset hidden={step !== 2}><legend className="text-xl font-bold text-navy">3. Your mobile number</legend><p className="mt-2 text-sm text-muted-foreground">We’ll send a one-time code to confirm the number. No website password is needed.</p><div className="mt-4 grid gap-3 sm:grid-cols-2"><input className={field} placeholder="Your name" aria-label="Your name" required value={name} onChange={e => setName(e.target.value)} /><input className={field} placeholder="10-digit mobile number" aria-label="Mobile number" inputMode="numeric" pattern="[6-9][0-9]{9}" required value={phone} onChange={e => { setPhone(e.target.value); setOtp(''); setVerified(false); setSent(false); setAddresses([]); setPayments([]); setSavedAddress(''); setSavedPayment(''); }} /></div><button type="button" disabled={busy || !/^[6-9]\d{9}$/.test(phone)} className={`${button} mt-3`} onClick={() => run(async () => { await post('send-code', { phone }); setOtp(''); setSent(true); setVerified(false); })}>Send verification code</button>{sent && !verified && <div className="mt-3 flex flex-wrap gap-2"><input className={`${field} max-w-48`} aria-label="Verification code" placeholder="6-digit code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={otp} onChange={e => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))} /><button type="button" className={button} disabled={busy || !/^[0-9]{6}$/.test(otp)} onClick={() => run(async () => { const result = await post('verify-code', { phone, otp }); setAddresses(result.addresses || []); setPayments(result.payments || []); setVerified(true); })}>Verify</button></div>}{verified && <p className="mt-3 text-primary-deep">Mobile number verified</p>}</fieldset>
      <fieldset hidden={step !== 3}><legend className="text-xl font-bold text-navy">4. Pickup details</legend>{verified && addresses.length > 0 && <label className="mt-4 block">Saved address<BookingSelect className={`${field} mt-1`} value={savedAddress} onChange={e => { const id = e.target.value; setSavedAddress(id); const a = addresses.find(x => String(x.id) === id); setCity(a ? String(a.city_id) : ''); setPincode(a?.pincode || ''); setAddress(a?.address_line_1 || ''); }}><option value="">Add a new address</option>{addresses.map(a => <option key={a.id} value={a.id}>{a.title || 'Address'} — {a.address_line_1}, {a.pincode}</option>)}</BookingSelect></label>}<div className="mt-4 grid gap-3 md:grid-cols-2">{!savedAddress && <><label>Address<input className={`${field} mt-1`} required value={address} onChange={e => setAddress(e.target.value)} /></label><label>City<BookingSelect className={`${field} mt-1`} required value={city} onChange={e => setCity(e.target.value)}><option value="">Select city</option>{data?.cities.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</BookingSelect></label><label>Pincode<input className={`${field} mt-1`} required pattern="[0-9]{6}" inputMode="numeric" value={pincode} onChange={e => setPincode(e.target.value)} /></label></>}<label>Pickup date<input className={`${field} mt-1`} type="date" required value={date} onChange={e => setDate(e.target.value)} /></label><label>Pickup time<BookingSelect className={`${field} mt-1`} required disabled={slotsLoading || !date} value={time} onChange={e => setTime(e.target.value)}><option value="">{slotsLoading ? 'Loading slots…' : 'Select an available slot'}</option>{slots.map(slot => <option key={slot.id} value={slot.id === 1 ? '10:00' : '14:00'} disabled={!slot.available}>{slot.label}{!slot.available ? ' (unavailable)' : ''}</option>)}</BookingSelect></label></div>{locationAvailable === true && <p className="mt-3 text-sm font-semibold text-primary-deep" role="status">Pickup service is available at this location.</p>}</fieldset>
      <fieldset hidden={step !== 4}><legend className="text-xl font-bold text-navy">5. Payout method</legend><p className="mt-2 text-sm text-muted-foreground">Choose how you want to receive payment.</p><label className="mt-3 block">Method<BookingSelect className={`${field} mt-1`} value={payout} onChange={e => { setPayout(e.target.value as 'upi' | 'bank'); setSavedPayment(''); }}><option value="upi">UPI transfer</option><option value="bank">Bank transfer</option></BookingSelect></label>{verified && payments.some(p => p.type === payout) && <label className="mt-3 block">Saved payment method<BookingSelect className={`${field} mt-1`} value={savedPayment} onChange={e => setSavedPayment(e.target.value)}><option value="">Add a new payment method</option>{payments.filter(p => p.type === payout).map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</BookingSelect></label>}{!savedPayment && (payout === 'upi' ? <label className="mt-3 block">UPI ID<input className={`${field} mt-1`} required value={upi} onChange={e => setUpi(e.target.value)} /></label> : <div className="mt-3 grid gap-3 md:grid-cols-2"><label>Account holder<input className={`${field} mt-1`} required value={holder} onChange={e => setHolder(e.target.value)} /></label><label>Bank name<input className={`${field} mt-1`} required value={bank} onChange={e => setBank(e.target.value)} /></label><label>Account number<input className={`${field} mt-1`} required value={account} onChange={e => setAccount(e.target.value)} /></label><label>IFSC code<input className={`${field} mt-1`} required value={ifsc} onChange={e => setIfsc(e.target.value.toUpperCase())} /></label></div>)}</fieldset>
      <div hidden={step !== 5} className="rounded-2xl border border-border p-5"><h3 className="font-bold text-navy">Estimated pickup value</h3><p className="mt-2 text-sm text-muted-foreground">Check the current pickup charge and booking eligibility before confirming. Final value is subject to collection.</p><button type="button" className={`${button} mt-3`} disabled={busy || !items.length} onClick={checkEstimate}>Check estimate</button>{estimate && <div className="mt-4 space-y-1" aria-live="polite"><p>Estimated item value: ₹{Number(estimate.basket_value).toFixed(2)}</p><p>Pickup charge: ₹{Number(estimate.pickup_charge).toFixed(2)}</p><p className="font-bold">Estimated value after charge: ₹{Math.max(0, Number(estimate.basket_value) - Number(estimate.pickup_charge)).toFixed(2)}</p><p className={estimate.can_book ? 'text-primary-deep' : 'text-red-700'}>{estimate.message}</p></div>}</div>
      {step === 0 && estimate && <div className="rounded-2xl border border-primary/20 bg-primary/5 p-5" aria-live="polite"><p className="text-sm font-semibold text-primary-deep">Your estimated pickup value</p><div className="mt-3 flex flex-wrap items-end justify-between gap-3"><div><p className="text-3xl font-bold text-navy">₹{Number(estimate.basket_value).toFixed(2)}</p><p className="mt-1 text-sm text-muted-foreground">Estimated value of your selected items</p></div><div className="text-sm text-muted-foreground"><p>Pickup charge: ₹{Number(estimate.pickup_charge).toFixed(2)}</p><p className="font-semibold text-navy">After charge: ₹{Math.max(0, Number(estimate.basket_value) - Number(estimate.pickup_charge)).toFixed(2)}</p></div></div><p className={`mt-3 text-sm ${estimate.can_book ? 'text-primary-deep' : 'text-red-700'}`}>{estimate.message} Final value is confirmed at pickup.</p></div>}
      <div className="flex items-center justify-between gap-3 border-t border-border pt-6">
        <button type="button" onClick={() => { setError(''); setStep(current => Math.max(0, current - 1)); }} disabled={step === 0 || busy} className="rounded-full border border-border px-5 py-3 font-semibold text-navy disabled:opacity-40">Back</button>
        <button type="submit" className={button} disabled={busy || !data || (step === 0 && !!estimate && !estimate.can_book) || (step === steps.length - 1 && (!verified || !estimate?.can_book))}>{busy ? 'Please wait…' : step === 0 && !estimate ? 'Show price' : step === steps.length - 1 ? 'Confirm pickup' : 'Continue'}</button>
      </div>
    </form>}
  </div></section>;
}
