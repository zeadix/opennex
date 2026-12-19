# Bash 5.1 / Readline 8.1 counts some invisible colour escapes as columns
# after a wrap. It also keeps its original prompt breaks across SIGWINCH.
# Keep a coloured, single-line host/path prefix outside the edited line,
# even when the initial pane is wide and will be split later. Bash expands
# the original prompt itself, exactly once. Leave multiline prompts alone.
if [[ ${PS1-} == *'\['* && ( $PS1 == *'\w'* || $PS1 == *'\W'* || $PS1 == *'@'* ) &&
      $PS1 != *'\n'* && $PS1 != *$'\n'* ]]; then
    case $PS1 in
        *'\$ ') PS1=${PS1%???}'\n\$ ' ;;
        *'$ '|*'# ') PS1=${PS1%??}'\n'${PS1: -2} ;;
    esac
fi
