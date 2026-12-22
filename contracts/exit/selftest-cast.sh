#!/usr/bin/env bash
# A stand-in for Foundry's cast, for selftest.sh's first part: it answers only what ahand.sh asks in
# withdraw and fund, from the environment (PENDING, ALLOWANCE), logs every call to $CAST_LOG and
# sends nothing. No chain is needed. It reproduces an earlier bug: amounts past 64 bits wrapped in
# bash's arithmetic. With SEND_REVERTS a send is refused with that data, and with PENDING_AFTER
# every read of pending after the first answers that sum, as if a part or all of it left, or a
# payout landed, in between. With TRANSFER_REVERTS the token refuses a transfer from Core with that
# reason.
echo "cast $*" >>"$CAST_LOG"
case $1 in
  code) echo 0x6080 ;;
  sig) printf '%s' "$2" | cksum | awk '{printf "0x%08x\n", $1}' ;; # four bytes of its own for each signature
  block) echo 1800000000 ;;
  compute-address) echo 0x313469E9EC48AaEAE9470496841c50446E28dB49 ;; # the pinned Core; selftest.sh checks the real one on its chain
  parse-units) # whole tokens to units, exactly: "10" at 18 decimals is 10 followed by 18 zeros
    whole=${2%%.*} fraction=""
    [[ $2 == *.* ]] && fraction=${2#*.}
    while ((${#fraction} < $3)); do fraction+=0; done
    units=$whole$fraction units=${units#"${units%%[!0]*}"}
    echo "${units:-0}" ;;
  format-units) echo "$2" ;;
  to-check-sum-address) [[ $2 == 0xaBcDef* ]] && echo 0xABCDEF1111111111111111111111111111111111 || echo "$2" ;; # one address has a slip in it
  send)
    if [[ -n ${SEND_REVERTS:-} ]]; then
      echo "Error: server returned an error response: execution reverted, data: \"$SEND_REVERTS\"" >&2
      exit 1
    fi
    printf 'transactionHash 0xabc\nstatus 1 (success)\nblockNumber 5\n' ;;
  call)
    if [[ $2 == --from ]]; then # the token asked, as Core, whether it would move the sum
      [[ $5 == transfer* ]] || { echo "unexpected call $5" >&2; exit 1; }
      if [[ -n ${TRANSFER_REVERTS:-} ]]; then
        echo "Error: server returned an error response: error code 3: execution reverted: $TRANSFER_REVERTS, data: \"0x08c379a0\"" >&2
        exit 1
      fi
      echo true
      exit 0
    fi
    case $3 in
      eip712Domain*) printf '0x0f\n"aHand"\n"core"\n31337\n0x313469E9EC48AaEAE9470496841c50446E28dB49\n0x00\n[]\n' ;;
      pending*)
        if [[ -n ${PENDING_AFTER:-} ]] && (($(grep -c ' pending(' "$CAST_LOG") > 1)); then
          echo "$PENDING_AFTER [x]"
        else
          echo "$PENDING [x]"
        fi ;;
      allowance*) echo "$ALLOWANCE [x]" ;;
      decimals*) echo 18 ;;
      symbol*) echo '"DAI"' ;;
      hands*) printf '0x2222222222222222222222222222222222222222\n1900000000\n1799000000\n0\n0x3333333333333333333333333333333333333333\n250\n7000\n1000000000000000000\n0x4444444444444444444444444444444444444444\n0x00\n' ;;
      *) echo "unexpected call $3" >&2; exit 1 ;;
    esac ;;
  *) echo "unexpected cast $1" >&2; exit 1 ;;
esac
