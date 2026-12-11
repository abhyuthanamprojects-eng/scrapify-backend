<?php

namespace Tests\Feature;

use App\Models\AppSetting;
use App\Models\Category;
use App\Models\City;
use App\Models\PricingRule;
use App\Models\User;
use App\Models\Warehouse;
use App\Services\Msg91Service;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Mockery\MockInterface;
use Tests\TestCase;

class WebPickupFlowTest extends TestCase
{
    use RefreshDatabase;

    public function test_options_include_image_priced_subcategories_for_the_shared_catalog(): void
    {
        $parent = Category::create([
            'name' => ['en' => 'E-Waste'],
            'slug' => 'e-waste',
            'status' => true,
        ]);
        $child = Category::create([
            'name' => ['en' => 'Air Conditioner'],
            'slug' => 'air-conditioner',
            'parent_id' => $parent->id,
            'status' => true,
            'image_path' => 'images/categories/air-conditioner.jpg',
        ]);
        PricingRule::create(['category_id' => $child->id, 'base_price' => 3050, 'status' => true]);

        $this->getJson('/web-pickup/options')
            ->assertOk()
            ->assertJsonPath('categories.0.children.0.name', 'Air Conditioner')
            ->assertJsonPath('categories.0.children.0.image', url('images/categories/air-conditioner.jpg'))
            ->assertJsonPath('categories.0.children.0.base_price', '3050.00');
    }

    public function test_verified_customer_can_book_with_server_calculated_charge_and_photo(): void
    {
        $this->seed(\Database\Seeders\RolePermissionSeeder::class);
        Storage::fake('public');
        AppSetting::set('scrap_proof_images_required', true, 'boolean');
        AppSetting::set('minimum_free_pickup_amount', 1000, 'integer');
        AppSetting::set('low_value_shipping_charge', 100, 'integer');
        AppSetting::set('minimum_basket_value_after_charge', 100, 'integer');
        $city = City::factory()->create();
        Warehouse::create(['name' => 'Test warehouse', 'code' => 'TEST01', 'address' => 'Test', 'status' => true, 'service_pincodes' => ['110001']]);
        $category = Category::create(['name' => ['en' => 'Metal'], 'slug' => 'metal-test', 'status' => true]);
        PricingRule::create(['category_id' => $category->id, 'base_price' => 250, 'status' => true]);
        $user = User::factory()->create(['phone' => '9876543210']);
        $user->assignRole('customer');
        $this->mock(Msg91Service::class, function (MockInterface $mock) {
            $mock->shouldReceive('sendOtp')->once()->andReturn(['success' => true]);
            $mock->shouldReceive('verifyOtp')->once()->andReturn(['success' => true]);
            $mock->shouldReceive('sendSms')->once()->withArgs(function ($phone, $template, $variables) {
                return $phone === '9876543210'
                    && $template === '6b18f6519cda3ec02800b8e3'
                    && isset($variables['VAR1'])
                    && str_starts_with($variables['VAR1'], 'SCR-');
            })->andReturn(['success' => true]);
        });
        $this->postJson('/web-pickup/send-code', ['phone' => $user->phone])->assertOk();
        $this->postJson('/web-pickup/verify-code', ['phone' => $user->phone, 'otp' => '123456'])->assertOk();
        $this->postJson('/web-pickup/check-location', ['pincode' => '110001'])
            ->assertOk()->assertJsonPath('serviceable', true);
        $this->postJson('/web-pickup/check-location', ['pincode' => '110002'])
            ->assertUnprocessable()->assertJsonPath('message', 'Service is not available at this location yet. Please try a different address or contact support.');
        $this->postJson('/web-pickup/eligibility', ['items' => [['category_id' => $category->id, 'quantity' => 2, 'estimated_price' => 99999]]])
            ->assertOk()->assertJsonPath('data.basket_value', 500)->assertJsonPath('data.pickup_charge', 100);
        $this->postJson('/web-pickup/eligibility', ['items' => [['category_id' => $category->id, 'quantity' => 4]]])
            ->assertOk()->assertJsonPath('data.pickup_charge', 0);
        $other = User::factory()->create();
        $otherAddress = $other->addresses()->create(['address_line_1' => 'Private address', 'pincode' => '110001', 'city_id' => $city->id]);
        $this->post('/web-pickup/book', [
            'name' => 'Customer', 'saved_address_id' => $otherAddress->id,
            'scheduled_at' => now()->addDays(2)->setTime(10, 0)->format('Y-m-d H:i:s'),
            'payout_method' => 'upi', 'upi_id' => 'customer@upi',
            'items' => [['category_id' => $category->id, 'quantity' => 2]],
            'proof_images' => ['front' => UploadedFile::fake()->image('scrap-front.jpg'), 'back' => UploadedFile::fake()->image('scrap-back.jpg'), 'top' => UploadedFile::fake()->image('scrap-top.jpg'), 'bottom' => UploadedFile::fake()->image('scrap-bottom.jpg')],
        ], ['Accept' => 'application/json'])->assertUnprocessable()->assertJsonPath('message', 'Please select one of your saved addresses.');
        $this->assertDatabaseCount('pickup_requests', 0);
        $this->post('/web-pickup/book', [
            'name' => 'Customer', 'address' => '123 Test Road', 'city_id' => $city->id, 'pincode' => '110001',
            'scheduled_at' => now()->addDays(2)->setTime(10, 0)->format('Y-m-d H:i:s'), 'payout_method' => 'upi', 'upi_id' => 'customer@upi',
            'items' => [['category_id' => $category->id, 'quantity' => 2]],
            'proof_images' => ['front' => UploadedFile::fake()->image('front.jpg'), 'back' => UploadedFile::fake()->image('back.jpg'), 'top' => UploadedFile::fake()->image('top.jpg')],
        ], ['Accept' => 'application/json'])->assertUnprocessable()->assertJsonValidationErrors('proof_images.bottom');
        $response = $this->post('/web-pickup/book', [
            'name' => 'Customer', 'address' => '123 Test Road', 'city_id' => $city->id, 'pincode' => '110001',
            'scheduled_at' => now()->addDays(2)->setTime(10, 0)->format('Y-m-d H:i:s'), 'payout_method' => 'upi', 'upi_id' => 'customer@upi',
            'items' => [['category_id' => $category->id, 'quantity' => 2, 'estimated_price' => 99999]],
            'proof_images' => ['front' => UploadedFile::fake()->image('scrap-front.jpg'), 'back' => UploadedFile::fake()->image('scrap-back.jpg'), 'top' => UploadedFile::fake()->image('scrap-top.jpg'), 'bottom' => UploadedFile::fake()->image('scrap-bottom.jpg')],
        ]);
        $response->assertCreated();
        $pickup = \App\Models\PickupRequest::where('customer_id', $user->id)->firstOrFail();
        $this->assertSame($pickup->pickup_code, $response->json('booking_code'));
        $this->assertEquals(400, $pickup->estimated_amount);
        $this->assertCount(4, $pickup->images);
        Storage::disk('public')->assertExists($pickup->images->first()->image_path);
        $this->assertDatabaseHas('payment_details', ['user_id' => $user->id, 'upi_id' => 'customer@upi']);
        $this->assertDatabaseHas('addresses', ['user_id' => $user->id, 'pincode' => '110001']);
    }
}
