#!/usr/bin/env bash
# Deploys Boxtopus to Google Cloud Run (web + API) with a Neon Postgres database. See docs/deploy-cloud-run.md.
#
# SAFE BY DEFAULT: with no flag this only PRINTS what it would do. Add --apply to run it for real.
# It never creates secrets (their values must not pass through a script) and never seeds the database.
#
#   PROJECT_ID=my-project deploy/cloud-run/deploy.sh           # dry run: prints the plan
#   PROJECT_ID=my-project deploy/cloud-run/deploy.sh --apply   # does it
set -euo pipefail

APPLY=0
for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

: "${PROJECT_ID:?set PROJECT_ID to your Google Cloud project id}"
REGION="${REGION:-us-central1}"
REPO="${REPO:-boxtopus}"
API_SERVICE="${API_SERVICE:-boxtopus-api}"
WEB_SERVICE="${WEB_SERVICE:-boxtopus-web}"
MIGRATE_JOB="${MIGRATE_JOB:-boxtopus-migrate}"
TAG="${TAG:-$(git rev-parse --short HEAD 2>/dev/null || echo manual)}"
TRUST_PROXY_HOPS="${TRUST_PROXY_HOPS:-0}"
SECRET_DB="${SECRET_DB:-boxtopus-database-url}"
SECRET_JWT="${SECRET_JWT:-boxtopus-jwt-secret}"
SECRET_KEY="${SECRET_KEY:-boxtopus-secrets-key}"

# Cost guard: these regions are the ones Cloud Run's free tier covers (re-check Google's page before relying on it).
case "$REGION" in
  us-central1|us-east1|us-west1) ;;
  *) if [ "${FORCE_REGION:-0}" != "1" ]; then
       echo "REGION=$REGION is outside the Cloud Run free-tier regions (us-central1, us-east1, us-west1). Set FORCE_REGION=1 to use it anyway." >&2
       exit 2
     fi ;;
esac

run() {
  printf '+'; printf ' %q' "$@"; printf '\n'
  if [ "$APPLY" = "1" ]; then "$@"; fi
}

# Cloud Run gives every service TWO valid addresses: the predictable one (name-PROJECTNUMBER.region.run.app, which this script
# builds from the project number) and an older hashed one (name-hash-uc.a.run.app). `status.url` returns only ONE of them, and
# it can be the hashed one, so comparing against it wrongly stopped the first real deploy (2026-12-20). The
# run.googleapis.com/urls annotation lists both, as a JSON array, so ask whether the address we rely on is among them.
# The match includes the surrounding quotes, so a longer address that merely starts with ours does not count.
service_urls() {
  gcloud run services describe "$1" --region "$REGION" --project "$PROJECT_ID" \
    --format "value(metadata.annotations['run.googleapis.com/urls'])"
}
service_has_url() { # service name, address we assumed
  case "$(service_urls "$1")" in
    *"\"$2\""*) return 0 ;;
    *) return 1 ;;
  esac
}

if [ "$APPLY" = "1" ]; then echo "== APPLY mode: changes WILL be made in project $PROJECT_ID ($REGION)"; else echo "== DRY RUN: nothing will be changed. Re-run with --apply to do it."; fi

# Read-only: the project number makes Cloud Run's address predictable, so the API can be told the web address (and the web
# build the API address) before either exists.
PROJECT_NUMBER="${PROJECT_NUMBER:-$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')}"
API_URL="https://${API_SERVICE}-${PROJECT_NUMBER}.${REGION}.run.app"
WEB_URL="https://${WEB_SERVICE}-${PROJECT_NUMBER}.${REGION}.run.app"
REGISTRY="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPO}"
IMAGE_API="${REGISTRY}/api:${TAG}"
IMAGE_MIGRATE="${REGISTRY}/migrate:${TAG}"
IMAGE_WEB="${REGISTRY}/web:${TAG}"
RUNTIME_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
echo "   api: $API_URL"
echo "   web: $WEB_URL"
echo "   tag: $TAG"

echo "== 1. Secrets must already exist (values are never handled here)"
for secret in "$SECRET_DB" "$SECRET_JWT" "$SECRET_KEY"; do
  if [ "$APPLY" = "1" ]; then
    gcloud secrets describe "$secret" --project "$PROJECT_ID" >/dev/null \
      || { echo "missing secret: $secret. Create it first (docs/deploy-cloud-run.md, step 3)." >&2; exit 1; }
  else
    echo "   (would check) secret $secret exists"
  fi
done

echo "== 2. Enable the APIs this needs"
run gcloud services enable run.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com --project "$PROJECT_ID"

echo "== 3. Image repository"
if [ "$APPLY" = "1" ] && gcloud artifacts repositories describe "$REPO" --location "$REGION" --project "$PROJECT_ID" >/dev/null 2>&1; then
  echo "   repository $REPO already exists"
else
  run gcloud artifacts repositories create "$REPO" --repository-format docker --location "$REGION" --project "$PROJECT_ID"
fi

echo "== 4. Let the runtime service account read ONLY these three secrets"
for secret in "$SECRET_DB" "$SECRET_JWT" "$SECRET_KEY"; do
  run gcloud secrets add-iam-policy-binding "$secret" --member "serviceAccount:${RUNTIME_SA}" --role roles/secretmanager.secretAccessor --project "$PROJECT_ID"
done

echo "== 5. Build the API and migration images (in Cloud Build, so they are linux/amd64)"
run gcloud builds submit . --config deploy/cloud-run/cloudbuild.api.yaml --substitutions "_IMAGE_API=${IMAGE_API},_IMAGE_MIGRATE=${IMAGE_MIGRATE}" --project "$PROJECT_ID"

echo "== 6. Migrate the database (one-shot job; stops here if it fails)"
run gcloud run jobs deploy "$MIGRATE_JOB" --image "$IMAGE_MIGRATE" --region "$REGION" --set-secrets "DATABASE_URL=${SECRET_DB}:latest" --max-retries 0 --task-timeout 300 --project "$PROJECT_ID"
run gcloud run jobs execute "$MIGRATE_JOB" --region "$REGION" --wait --project "$PROJECT_ID"

echo "== 7. Deploy the API (one instance only: the rate limiter is in memory; it is also the spending cap)"
run gcloud run deploy "$API_SERVICE" --image "$IMAGE_API" --region "$REGION" --port 4000 \
  --min-instances 0 --max-instances 1 --memory 512Mi --cpu 1 --allow-unauthenticated \
  --set-env-vars "NODE_ENV=production,LOG_FORMAT=gcp,DEMO_LOGIN=${DEMO_LOGIN:-1},WOO_SYNC_INTERVAL_MINUTES=0,TRUST_PROXY_HOPS=${TRUST_PROXY_HOPS},ALLOWED_ORIGINS=${WEB_URL},APP_BASE_URL=${WEB_URL}" \
  --set-secrets "DATABASE_URL=${SECRET_DB}:latest,JWT_SECRET=${SECRET_JWT}:latest,SECRETS_ENCRYPTION_KEY=${SECRET_KEY}:latest" \
  --project "$PROJECT_ID"

echo "== 8. Check Cloud Run gave the addresses we predicted (the web build and the CORS allowlist depend on them)"
if [ "$APPLY" = "1" ]; then
  if ! service_has_url "$API_SERVICE" "$API_URL"; then
    echo "Cloud Run does not list $API_URL as an address of $API_SERVICE (it lists: $(service_urls "$API_SERVICE")). Stop: the web build and ALLOWED_ORIGINS would be wrong." >&2
    exit 1
  fi
else
  echo "   (would compare) the API's real address with $API_URL"
fi

echo "== 9. Build and deploy the web app (API address baked in)"
run gcloud builds submit . --config deploy/cloud-run/cloudbuild.web.yaml --substitutions "_IMAGE_WEB=${IMAGE_WEB},_API_URL=${API_URL}" --project "$PROJECT_ID"
run gcloud run deploy "$WEB_SERVICE" --image "$IMAGE_WEB" --region "$REGION" --port 3000 \
  --min-instances 0 --max-instances 1 --memory 1Gi --cpu 1 --cpu-boost --allow-unauthenticated \
  --set-env-vars "NODE_ENV=production,DEMO_LOGIN=${DEMO_LOGIN:-1}" --project "$PROJECT_ID"

if [ "$APPLY" = "1" ]; then
  if ! service_has_url "$WEB_SERVICE" "$WEB_URL"; then
    echo "Cloud Run does not list $WEB_URL as an address of $WEB_SERVICE (it lists: $(service_urls "$WEB_SERVICE")). ALLOWED_ORIGINS was set to $WEB_URL: update the API's ALLOWED_ORIGINS and APP_BASE_URL." >&2
    exit 1
  fi
fi

echo "== Done. Smoke test:"
echo "   curl -s ${API_URL}/health/ready      # {\"ok\":true,\"db\":\"up\"}"
echo "   curl -s ${WEB_URL}/api/health/ready  # the same, through the web app"
echo "   open ${WEB_URL}/login"
