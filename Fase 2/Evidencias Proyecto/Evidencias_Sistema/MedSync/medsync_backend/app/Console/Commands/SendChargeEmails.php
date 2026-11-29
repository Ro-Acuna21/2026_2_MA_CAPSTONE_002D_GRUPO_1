<?php

namespace App\Console\Commands;

use App\Models\Core\MedicalCenter;
use App\Services\Billing\ChargeEmailNotifier;
use App\Services\Tenants\TenantConnectionResolver;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Throwable;

class SendChargeEmails extends Command
{
    protected $signature = 'medsync:send-charge-emails';

    protected $description = 'Envia correos pendientes de cobros clinicos por centro';

    public function handle(TenantConnectionResolver $resolver, ChargeEmailNotifier $notifier): int
    {
        if (! $notifier->configured()) {
            $this->warn('Configura un servidor de correo SMTP o sendmail y MAIL_FROM_ADDRESS.');
            return self::FAILURE;
        }

        foreach (MedicalCenter::query()->where('is_active', true)->cursor() as $center) {
            try {
                $resolver->connect($center);
                $ids = DB::connection('center')->table('charge_email_notifications')
                    ->where(function ($query) {
                        $query->where(function ($pending) {
                            $pending->where('status', 'PENDING')->where('next_attempt_at', '<=', now());
                        })->orWhere(function ($stale) {
                            $stale->where('status', 'SENDING')->where('updated_at', '<=', now()->subMinutes(10));
                        });
                    })->where('attempts', '<', 5)->orderBy('id')->limit(100)->pluck('care_indication_id');
                foreach ($ids as $id) {
                    $notifier->send((int) $id, $center);
                }
            } catch (Throwable $error) {
                Log::error('No se pudieron procesar correos de cobros del centro.', [
                    'center_id' => $center->id, 'error' => $error->getMessage(),
                ]);
            }
        }

        return self::SUCCESS;
    }
}
