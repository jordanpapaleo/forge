#!/bin/sh
# Stand-in for `gh` in tests. Records its args; answers from $FAKE_GH_DIR.
echo "$*" >> "$FAKE_GH_ARGS"
case "$1 $2" in
  "auth status")
    if [ -z "$4" ]; then
      for h in $FAKE_GH_HOSTS; do echo "$h" >&2; echo "  ✓ Logged in to $h" >&2; done; exit 0
    fi
    if [ "${FAKE_GH_AUTH:-0}" = "0" ]; then echo "Logged in to $4" >&2; exit 0; fi
    echo "You are not logged into any GitHub hosts. To log in, run: gh auth login" >&2; exit 1 ;;
  "pr view")
    if [ -f "$FAKE_GH_DIR/pr_view.err" ]; then cat "$FAKE_GH_DIR/pr_view.err" >&2; exit 1; fi
    if [ -f "$FAKE_GH_DIR/pr_view.json" ]; then cat "$FAKE_GH_DIR/pr_view.json"; exit 0; fi
    echo 'no pull requests found for branch "feat"' >&2; exit 1 ;;
  "pr checks") cat "$FAKE_GH_DIR/pr_checks.json"; exit 8 ;;
  "pr list") cat "$FAKE_GH_DIR/pr_list.json" ;;
  "pr create") echo "https://github.com/o/r/pull/143" ;;
  "api "*) cat "$FAKE_GH_DIR/api.json" ;;
  *) echo "unexpected: $*" >&2; exit 2 ;;
esac
