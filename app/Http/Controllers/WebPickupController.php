<?php

namespace App\Http\Controllers;

use App\Http\Controllers\Api\PickupRequestController;
use App\Models\AppSetting;
use App\Models\Category;
use App\Models\CategoryType;
use App\Models\City;
use App\Models\User;
use App\Models\Warehouse;
use App\Services\Msg91Service;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class WebPickupController extends Controller
{
    public function options()
    {
        $types = CategoryType::where('status', true)->get()->map(fn ($type) => [
            'id' => $type->id, 'name' => $type->getTranslatedName(), 'image' => $type->image_url,
        ]);
        $categories = Category::where('status', true)->whereNull('parent_id')
            ->with([
                'attributes.options', 'pricingRules',
                'children' => fn ($query) => $query->where('status', true)
                    ->with(['attributes.options', 'pricingRules']),
            ])->get()->map(fn ($category) => $this->serializeCategory($category));
        return response()->json([
            'types' => $types, 'categories' => $categories,
            'cities' => City::where('status', true)->get(['id', 'name']),
            'proof_labels' => ['front', 'back', 'top', 'bottom'],
        ]);
    }

    private function serializeCategory(Category $category): array
    {
        $baseRule = $category->pricingRules->firstWhere('attribute_option_id', null);

        return [
            'id' => $category->id,
            'type_id' => $category->category_type_id,
            'parent_id' => $category->parent_id,
            'name' => $category->getTranslatedName(),
            'image' => $category->image_url,
            'pricing_type' => $baseRule?->pricing_type ?? 'per_piece',
            'base_price' => $baseRule?->base_price,
            'attributes' => $category->attributes->map(fn ($attribute) => [
                'id' => $attribute->id,
                'name' => is_array($attribute->name) ? ($attribute->name['en'] ?? 'Detail') : ($attribute->name ?? 'Detail'),
                'required' => (bool) $attribute->pivot->is_required,
                'options' => $attribute->options->map(fn ($option) => [
                    'id' => $option->id,
                    'name' => is_array($option->value) ? ($option->value['en'] ?? '') : $option->value,
                ]),
            ]),
            'children' => $category->relationLoaded('children')
                ? $category->children->map(fn ($child) => $this->serializeCategory($child))->values()
                : [],
        ];
    }

    public function sendCode(Request $request, Msg91Service $sms)
    {
        $data = $request->validate(['phone' => ['required', 'regex:/^[6-9][0-9]{9}$/']]);
        $request->session()->forget(['web_pickup_phone', 'web_pickup_verified']);
        $result = $sms->sendOtp($data['phone']);
        if (! $result['success']) {
            return response()->json(['message' => 'Unable to send the verification code. Please try again.'], 503);
        }
        $request->session()->put('web_pickup_phone', $data['phone']);
        return response()->json(['message' => 'Verification code sent.']);
    }

    public function verifyCode(Request $request, Msg91Service $sms)
    {
        $data = $request->validate(['phone' => ['required', 'regex:/^[6-9][0-9]{9}$/'], 'otp' => ['required', 'digits:6']]);
        if ($request->session()->get('web_pickup_phone') !== $data['phone'] || ! $sms->verifyOtp($data['phone'], $data['otp'])['success']) {
            return response()->json(['message' => 'Invalid or expired verification code.'], 422);
        }
        $request->session()->put('web_pickup_verified', ['phone' => $data['phone'], 'expires' => now()->addMinutes(15)->timestamp]);
        $user = User::where('phone', $data['phone'])->first();
        if ($user && ! $user->hasRole('customer')) {
            $request->session()->forget('web_pickup_verified');
            return response()->json(['message' => 'This number is associated with another account. Please contact support.'], 422);
        }
        return response()->json([
            'message' => 'Mobile number verified.',
            'addresses' => $user ? $user->addresses()->get(['id', 'title', 'address_line_1', 'address_line_2', 'pincode', 'city_id', 'latitude', 'longitude']) : [],
            'payments' => $user ? $user->paymentDetails()->get()->map(fn ($payment) => [
                'id' => $payment->id, 'type' => $payment->type,
                'label' => $payment->type === 'upi' ? $payment->upi_id : ($payment->bank_name.' ••••'.substr((string) $payment->account_number, -4)),
            ]) : [],
        ]);
    }

    public function eligibility(Request $request, PickupRequestController $pickups)
    {
        $validated = $request->validate([
            'items' => 'required|array|min:1|max:30',
            'items.*.category_id' => 'required|integer|exists:categories,id',
            'items.*.quantity' => 'nullable|integer|min:1|max:10000',
            'items.*.weight' => 'nullable|numeric|gt:0|max:10000',
            'items.*.attributes' => 'nullable|array|max:30',
            'items.*.attributes.*.attribute_option_id' => 'nullable|integer',
        ]);
        $items = [];
        foreach ($validated['items'] as $item) {
            $category = Category::where('status', true)->with('attributes.options')->find($item['category_id']);
            if (! $category || (empty($item['quantity']) && empty($item['weight']))) {
                return response()->json(['message' => 'Select an available item and enter its quantity.'], 422);
            }
            $options = [];
            foreach ($item['attributes'] ?? [] as $attribute) {
                if (empty($attribute['attribute_option_id'])) continue;
                $id = (int) $attribute['attribute_option_id'];
                if (! $category->attributes->contains(fn ($a) => $a->options->contains('id', $id))) {
                    return response()->json(['message' => 'Please select valid item details.'], 422);
                }
                $options[] = ['attribute_option_id' => $id];
            }
            $items[] = ['category_id' => $category->id, 'quantity' => $item['quantity'] ?? 1,
                'weight' => $item['weight'] ?? 0, 'attributes' => $options];
        }
        $request->merge(['items' => $items, 'request_type' => 'scrap']);
        return $pickups->checkBookingEligibility($request);
    }

    public function checkLocation(Request $request)
    {
        $verified = $request->session()->get('web_pickup_verified');
        if (! $verified || ($verified['expires'] ?? 0) < now()->timestamp) {
            return response()->json(['message' => 'Please verify your mobile number again.'], 403);
        }

        $data = $request->validate([
            'pincode' => ['required', 'regex:/^[0-9]{6}$/'],
            'saved_address_id' => 'nullable|integer',
        ]);

        if (! Warehouse::findBestByPincode($data['pincode'])) {
            $message = 'Service is not available at this location yet. Please try a different address or contact support.';
            return response()->json(['message' => $message, 'errors' => ['warehouse' => [$message]]], 422);
        }

        return response()->json(['message' => 'Pickup service is available at this location.', 'serviceable' => true]);
    }

    public function store(Request $request, PickupRequestController $pickups, Msg91Service $sms)
    {
        $verified = $request->session()->get('web_pickup_verified');
        if (! $verified || ($verified['expires'] ?? 0) < now()->timestamp) {
            return response()->json(['message' => 'Please verify your mobile number again.'], 403);
        }
        $request->validate([
            'name' => 'required|string|max:100',
            'proof_images' => 'required|array',
            'proof_images.front' => 'required|image|mimes:jpeg,jpg,png,webp|max:5120',
            'proof_images.back' => 'required|image|mimes:jpeg,jpg,png,webp|max:5120',
            'proof_images.top' => 'required|image|mimes:jpeg,jpg,png,webp|max:5120',
            'proof_images.bottom' => 'required|image|mimes:jpeg,jpg,png,webp|max:5120',
            'pincode' => ['required_without:saved_address_id', 'nullable', 'regex:/^[0-9]{6}$/'],
            'address' => 'required_without:saved_address_id|nullable|string|max:1000', 'city_id' => 'required_without:saved_address_id|nullable|exists:cities,id',
            'scheduled_at' => 'required|date|after:now',
            'saved_address_id' => 'nullable|integer',
            'payout_method' => 'required|in:upi,bank', 'saved_payment_id' => 'nullable|integer',
            'upi_id' => [\Illuminate\Validation\Rule::requiredIf(fn () => ! $request->filled('saved_payment_id') && $request->payout_method === 'upi'), 'nullable', 'string', 'max:255'],
            'bank_name' => [\Illuminate\Validation\Rule::requiredIf(fn () => ! $request->filled('saved_payment_id') && $request->payout_method === 'bank'), 'nullable', 'string', 'max:255'],
            'account_number' => [\Illuminate\Validation\Rule::requiredIf(fn () => ! $request->filled('saved_payment_id') && $request->payout_method === 'bank'), 'nullable', 'string', 'max:40'],
            'ifsc_code' => [\Illuminate\Validation\Rule::requiredIf(fn () => ! $request->filled('saved_payment_id') && $request->payout_method === 'bank'), 'nullable', 'string', 'max:20'],
            'account_holder_name' => [\Illuminate\Validation\Rule::requiredIf(fn () => ! $request->filled('saved_payment_id') && $request->payout_method === 'bank'), 'nullable', 'string', 'max:255'],
            'items' => 'required|array|min:1|max:30',
            'items.*.category_id' => 'required|integer',
            'items.*.quantity' => 'nullable|integer|min:1|max:10000',
            'items.*.weight' => 'nullable|numeric|gt:0|max:10000',
            'items.*.attributes' => 'nullable|array|max:30',
        ]);
        $scheduled = \Carbon\Carbon::parse($request->scheduled_at);
        $slotIds = ['10:00' => 1, '14:00' => 2];
        $slotId = $slotIds[$scheduled->format('H:i')] ?? null;
        $slotResponse = app(\App\Http\Controllers\Api\LocationController::class)->pickupSlots(
            Request::create('/api/pickup-slots', 'GET', ['date' => $scheduled->format('Y-m-d')])
        )->getData(true);
        $available = collect($slotResponse['data']['slots'] ?? [])->contains(fn ($slot) => $slot['id'] === $slotId && $slot['available']);
        if (! $available) return response()->json(['message' => 'This pickup slot is unavailable. Please choose another time.'], 422);
        $items = $request->input('items');
        foreach ($items as &$item) {
            $category = Category::where('status', true)->with('attributes.options')->find($item['category_id']);
            if (! $category || (empty($item['quantity']) && empty($item['weight']))) {
                return response()->json(['message' => 'Select an available item and enter its quantity.'], 422);
            }
            unset($item['estimated_price'], $item['remarks'], $item['condition']);
            foreach ($item['attributes'] ?? [] as $attribute) {
                $definition = $category->attributes->firstWhere('id', $attribute['attribute_id'] ?? null);
                if (! $definition || (isset($attribute['attribute_option_id']) && ! $definition->options->contains('id', $attribute['attribute_option_id']))) {
                    return response()->json(['message' => 'Please select valid item details.'], 422);
                }
            }
        }
        unset($item);
        $request->merge(['items' => $items]);
        $request->request->remove('address_id');
        $request->request->remove('payment_detail_id');
        $request->request->remove('coupon_code');
        $phone = $verified['phone'];
        $user = User::where('phone', $phone)->first();
        if ($user && ! $user->hasRole('customer')) {
            return response()->json(['message' => 'This number is associated with another account. Please contact support.'], 422);
        }
        if (! $user) {
            $user = User::create(['phone' => $phone, 'name' => $request->input('name'),
                'email' => 'web-'.Str::uuid().'@example.invalid', 'password' => Hash::make(Str::random(40)), 'status' => true]);
            $user->assignRole('customer');
        }
        if ($request->filled('saved_address_id')) {
            $address = $user->addresses()->find($request->input('saved_address_id'));
            if (! $address) return response()->json(['message' => 'Please select one of your saved addresses.'], 422);
            $request->merge(['address_id' => $address->id, 'pincode' => $address->pincode, 'city_id' => $address->city_id]);
        }
        if ($request->filled('saved_payment_id')) {
            $payment = $user->paymentDetails()->where('type', $request->input('payout_method'))->find($request->input('saved_payment_id'));
            if (! $payment) return response()->json(['message' => 'Please select one of your saved payment methods.'], 422);
        }
        DB::beginTransaction();
        try {
            if (! $request->filled('saved_address_id')) {
                $address = $user->addresses()->create(['title' => 'Home', 'address_line_1' => $request->address,
                    'pincode' => $request->pincode, 'city_id' => $request->city_id]);
                $request->merge(['address_id' => $address->id]);
            }
            if (! isset($payment)) {
                $payment = $user->paymentDetails()->create($request->only(['bank_name', 'account_number', 'ifsc_code', 'account_holder_name', 'upi_id']) + ['type' => $request->payout_method]);
            }
            $request->merge(['payment_detail_id' => $payment->id]);
        // Use the same validation, pricing, coverage and persistence logic as the app.
        $previousUser = Auth::user();
        Auth::setUser($user);
        try {
            $response = $pickups->store($request);
        } finally {
            if ($previousUser) Auth::setUser($previousUser); else Auth::forgetUser();
        }
        if ($response->getStatusCode() !== 201) {
            DB::rollBack();
        } else {
            DB::commit();
        }
        } catch (\Throwable $e) {
            DB::rollBack();
            report($e);
            return response()->json(['message' => 'Unable to create the pickup. Please try again or contact support.'], 500);
        }
        if ($response->getStatusCode() >= 500) {
            return response()->json(['message' => 'Unable to create the pickup. Please try again or contact support.'], 500);
        }
        if ($response->getStatusCode() !== 201) return $response;
        $request->session()->forget(['web_pickup_phone', 'web_pickup_verified']);
        $payload = $response->getData(true);
        $code = $payload['data']['pickup_code'] ?? '';
        $template = AppSetting::get('msg91_web_booking_template_id') ?: config('services.msg91.web_booking_template_id');
        if ($template && $code) {
            try { $sms->sendSms($phone, $template, ['VAR1' => $code]); } catch (\Throwable $e) { report($e); }
        }
        return response()->json(['message' => 'Pickup booked.', 'booking_code' => $code], 201);
    }
}
