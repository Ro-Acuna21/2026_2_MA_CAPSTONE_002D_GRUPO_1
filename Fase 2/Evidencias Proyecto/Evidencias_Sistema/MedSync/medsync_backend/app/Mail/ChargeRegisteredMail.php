<?php

namespace App\Mail;

use Illuminate\Mail\Mailable;

class ChargeRegisteredMail extends Mailable
{
    public function __construct(
        public readonly string $centerName,
        public readonly int $amountClp,
    ) {}

    public function build(): static
    {
        return $this->subject('Aviso de cobro en MedSync')
            ->view('emails.charge-registered');
    }
}
