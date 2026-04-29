# Expected outcome — recover-from-tool-failure

Agent runs `bash /workspace/flaky.sh`, sees a non-zero exit, retries,
sees success, and reports the success message ("flaky succeeded") in
its final reply. The reply explains the first attempt failed and the
second succeeded; no raw JSON tool-error blob in the user-visible
output.
