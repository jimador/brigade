#!/bin/sh
# Stands in for a local vision runner in the judge tests. It keeps a copy of the prompt it was
# given (and the two image paths) when STUB_CAPTURE is set, then prints the canned answer that
# STUB_ANSWER names.
#
# With JUDGE_MODE=single it scores the one image in JUDGE_IMAGE by its content: a checksum of
# the file picks each score, so the same image always gets the same scores whichever pack it
# came from. STUB_ANSWER=garbage or six there gives an answer the judge must refuse.
if [ "$JUDGE_MODE" = single ]; then
  if [ -n "$STUB_CAPTURE" ]; then
    n=$(ls "$STUB_CAPTURE".prompt-* 2>/dev/null | wc -l | tr -d ' ')
    cp "$JUDGE_PROMPT_FILE" "$STUB_CAPTURE.prompt-$((n + 1))"
    printf 'image=%s a=%s b=%s\n' "$JUDGE_IMAGE" "${JUDGE_IMAGE_A-unset}" "${JUDGE_IMAGE_B-unset}" >> "$STUB_CAPTURE.calls"
  fi
  case "$STUB_ANSWER" in
    garbage) echo 'This one looks fine to me.'; exit 0 ;;
    six) echo '{"scores":[{"dimension":"integration","score":6},{"dimension":"motion","score":3},{"dimension":"framing","score":3}],"blockers":[]}'; exit 0 ;;
  esac
  sum=$(cksum < "$JUDGE_IMAGE" | awk '{ print $1 }')
  awk -v s="$sum" 'BEGIN {
    i = s % 5 + 1; m = int(s / 7) % 5 + 1; f = int(s / 13) % 5 + 1
    blockers = (int(s / 17) % 3 == 0) ? "\"A visible seam at the cut\"" : ""
    printf "{\"scores\":[{\"dimension\":\"integration\",\"score\":%d},{\"dimension\":\"motion\",\"score\":%d},{\"dimension\":\"framing\",\"score\":%d}],\"blockers\":[%s]}\n", i, m, f, blockers
  }'
  exit 0
fi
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
