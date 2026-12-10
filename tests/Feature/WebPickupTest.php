<?php

namespace Tests\Feature;

use App\Services\Msg91Service;
use Mockery\MockInterface;
use Tests\TestCase;

class WebPickupTest extends TestCase
{
    public function test_booking_requires_verified_phone(): void
    {
        $this->mock(Msg91Service::class);
        $this->postJson('/web-pickup/book', [])->assertForbidden();
    }

    public function test_verification_is_bound_to_the_number_that_requested_the_code(): void
    {
        $this->mock(Msg91Service::class, function (MockInterface $mock) {
            $mock->shouldReceive('sendOtp')->once()->andReturn(['success' => true]);
            $mock->shouldNotReceive('verifyOtp');
        });
        $this->postJson('/web-pickup/send-code', ['phone' => '9876543210'])->assertOk();
        $this->postJson('/web-pickup/verify-code', ['phone' => '9876543211', 'otp' => '123456'])->assertUnprocessable();
    }

    public function test_failed_code_does_not_authorize_booking(): void
    {
        $this->mock(Msg91Service::class, function (MockInterface $mock) {
            $mock->shouldReceive('sendOtp')->once()->andReturn(['success' => true]);
            $mock->shouldReceive('verifyOtp')->once()->andReturn(['success' => false]);
        });
        $this->postJson('/web-pickup/send-code', ['phone' => '9876543210'])->assertOk();
        $this->postJson('/web-pickup/verify-code', ['phone' => '9876543210', 'otp' => '123456'])->assertUnprocessable();
        $this->postJson('/web-pickup/book', [])->assertForbidden();
    }

    public function test_four_digit_code_is_rejected_before_msg91_verification(): void
    {
        $this->mock(Msg91Service::class, function (MockInterface $mock) {
            $mock->shouldReceive('sendOtp')->once()->andReturn(['success' => true]);
            $mock->shouldNotReceive('verifyOtp');
        });
        $this->postJson('/web-pickup/send-code', ['phone' => '9876543210'])->assertOk();
        $this->postJson('/web-pickup/verify-code', ['phone' => '9876543210', 'otp' => '1234'])
            ->assertUnprocessable()->assertJsonValidationErrors('otp');
    }
}
