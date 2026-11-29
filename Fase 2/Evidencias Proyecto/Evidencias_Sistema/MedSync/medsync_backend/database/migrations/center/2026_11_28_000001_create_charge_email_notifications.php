<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::connection('center')->create('charge_email_notifications', function (Blueprint $table) {
            $table->id();
            $table->foreignId('care_indication_id')->unique()->constrained('care_indications')->restrictOnDelete();
            $table->string('status', 12)->default('PENDING');
            $table->unsignedTinyInteger('attempts')->default(0);
            $table->timestamp('next_attempt_at')->nullable();
            $table->timestamp('sent_at')->nullable();
            $table->string('last_error', 120)->nullable();
            $table->timestamps();
            $table->index(['status', 'next_attempt_at']);
        });
    }

    public function down(): void
    {
        Schema::connection('center')->dropIfExists('charge_email_notifications');
    }
};
