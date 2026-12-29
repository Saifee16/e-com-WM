CREATE TABLE IF NOT EXISTS admin_factors (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    encrypted_secret text NOT NULL,
    last_step bigint NOT NULL,
    recovery_hashes text[] NOT NULL
  );
