<?php

namespace Tests\Feature;

use App\Services\Msg91Service;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class Msg91OtpLengthTest extends TestCase
{
    use RefreshDatabase;

    public function test_msg91_generates_a_four_digit_otp(): void
    {
        Http::fake(['control.msg91.com/*' => Http::response(['type' => 'success', 'message' => 'sent'])]);

        $result = app(Msg91Service::class)->sendOtp('9876543210', ['name' => 'Customer']);

        $this->assertTrue($result['success']);
        Http::assertSent(fn ($request) => str_contains($request->url(), 'otp_length=4')
            && !array_key_exists('OTP', $request->data()));
    }
}
