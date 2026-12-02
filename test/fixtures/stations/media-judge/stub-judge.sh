#!/bin/sh
# Stands in for a local vision runner in the judge tests. It keeps a copy of the prompt it was
# given (and the two image paths) when STUB_CAPTURE is set, then prints the canned answer that
# STUB_ANSWER names.
if [ -n "$STUB_CAPTURE" ]; then
  cp "$JUDGE_PROMPT_FILE" "$STUB_CAPTURE"
  printf '%s\n%s\n' "$JUDGE_IMAGE_A" "$JUDGE_IMAGE_B" > "$STUB_CAPTURE.images"
fi
case "$STUB_ANSWER" in
  A) echo '{"outcome":"A","scores":[{"dimension":"integration","a":4,"b":2},{"dimension":"motion","a":5,"b":3},{"dimension":"framing","a":3,"b":3}],"blockers":[]}' ;;
  B) echo '{"outcome":"B","scores":[{"dimension":"integration","a":2,"b":4},{"dimension":"motion","a":3,"b":5},{"dimension":"framing","a":3,"b":3}],"blockers":[{"side":"A","text":"A visible seam at the cut"}]}' ;;
  TIE) echo '{"outcome":"TIE","scores":[{"dimension":"integration","a":3,"b":3},{"dimension":"motion","a":4,"b":4},{"dimension":"framing","a":2,"b":2}],"blockers":["B: Audio drifts late in the second shot"]}' ;;
  garbage) echo 'I think A looks better overall.' ;;
  six) echo '{"outcome":"A","scores":[{"dimension":"integration","a":6,"b":2},{"dimension":"motion","a":5,"b":3},{"dimension":"framing","a":3,"b":3}],"blockers":[]}' ;;
  unknown) echo '{"outcome":"A","scores":[{"dimension":"integration","a":4,"b":2},{"dimension":"motion","a":5,"b":3},{"dimension":"lighting","a":3,"b":3}],"blockers":[]}' ;;
  unprefixed) echo '{"outcome":"A","scores":[{"dimension":"integration","a":4,"b":2},{"dimension":"motion","a":5,"b":3},{"dimension":"framing","a":3,"b":3}],"blockers":["a seam at the cut"]}' ;;
  *) echo "stub-judge: no canned answer named $STUB_ANSWER" >&2; exit 1 ;;
esac
