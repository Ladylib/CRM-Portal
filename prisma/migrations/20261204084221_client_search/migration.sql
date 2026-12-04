-- Trigram search support for client name/email "contains" queries.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateIndex
CREATE INDEX "Client_displayName_trgm_idx" ON "Client" USING GIN ("displayName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Client_legalName_trgm_idx" ON "Client" USING GIN ("legalName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Client_email_trgm_idx" ON "Client" USING GIN ("email" gin_trgm_ops);
