<?php

namespace App\Services\Billing;

use App\Mail\ChargeRegisteredMail;
use App\Models\Core\MedicalCenter;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Throwable;

class ChargeEmailNotifier
{
    public function configured(): bool
    {
        $mailer = config('mail.default');

        if (app()->environment('testing') && $mailer === 'array') {
            return true;
        }

        return in_array($mailer, ['smtp', 'sendmail'], true)
            && filled(config('mail.from.address'));
    }

    public function record(int $chargeId): void
    {
        DB::connection('center')->table('charge_email_notifications')->insertOrIgnore([
            'care_indication_id' => $chargeId,
            'status' => 'PENDING',
            'next_attempt_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function send(int $chargeId, MedicalCenter $center): void
    {
        if (! $this->configured()) {
            return; // A log or array mailer outside tests does not deliver mail.
        }

        $db = DB::connection('center');
        $claimed = $db->transaction(function () use ($db, $chargeId) {
            $notification = $db->table('charge_email_notifications')
                ->where('care_indication_id', $chargeId)->lockForUpdate()->first();
            if (! $notification || $notification->attempts >= 5) {
                return false;
            }
            $due = $notification->status === 'PENDING'
                && $notification->next_attempt_at <= now();
            $stale = $notification->status === 'SENDING'
                && $notification->updated_at <= now()->subMinutes(10);
            if (! $due && ! $stale) {
                return false;
            }
            $db->table('charge_email_notifications')->where('id', $notification->id)->update([
                'status' => 'SENDING', 'attempts' => $notification->attempts + 1,
                'updated_at' => now(),
            ]);

            return true;
        });
        if (! $claimed) {
            return;
        }

        $charge = $db->table('care_indications as i')
            ->join('patients as p', 'p.id', '=', 'i.patient_id')
            ->where('i.id', $chargeId)
            ->first(['i.status', 'i.amount_clp', 'p.email']);
        $email = $charge && filter_var($charge->email, FILTER_VALIDATE_EMAIL)
            ? $charge->email : null;
        if (! $charge || $charge->status !== 'CHARGED' || ! $email) {
            $db->table('charge_email_notifications')->where('care_indication_id', $chargeId)->update([
                'status' => 'SKIPPED',
                'last_error' => ! $charge || $charge->status !== 'CHARGED' ? 'Cargo no vigente' : 'Sin correo valido',
                'updated_at' => now(),
            ]);
            return;
        }

        try {
            Mail::to($email)->send(new ChargeRegisteredMail($center->name, (int) $charge->amount_clp));
            $db->table('charge_email_notifications')->where('care_indication_id', $chargeId)->update([
                'status' => 'SENT', 'sent_at' => now(),
                'last_error' => null, 'updated_at' => now(),
            ]);
        } catch (Throwable $error) {
            $attempts = (int) $db->table('charge_email_notifications')
                ->where('care_indication_id', $chargeId)->value('attempts');
            $db->table('charge_email_notifications')->where('care_indication_id', $chargeId)->update([
                'status' => $attempts >= 5 ? 'FAILED' : 'PENDING',
                'next_attempt_at' => now()->addMinutes(min(60, 2 ** $attempts)),
                'last_error' => mb_substr($error->getMessage(), 0, 120),
                'updated_at' => now(),
            ]);
        }
    }
}
