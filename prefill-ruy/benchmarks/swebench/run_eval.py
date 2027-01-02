from __future__ import annotations
from eval_config import (
    SCRIPT_DIR,
    REPO_ROOT,
    DEFAULT_TASKS,
    DEFAULT_RESULTS,
    DEFAULT_REPORT,
    DEFAULT_HARNESSES,
    DEFAULT_MODEL,
    DEFAULT_TIMEOUT,
    PI_BIN,
    OPENCODE_BIN,
    CODEX_BIN,
    FX_BIN,
    RUY_BIN,
    DJANGO_TEST_RE,
)
from eval_process import (
    fmt_tokens,
    remove_tree,
    run_cmd,
    resolve_docker_image,
    extract_testbed,
)
from eval_execution import (
    build_prompt,
    build_harness_command,
    run_with_timeout,
)
from eval_telemetry import (
    iter_json_objects,
    empty_telemetry,
    finalize_telemetry,
    parse_ruy_output,
    parse_pi_output,
    parse_opencode_output,
    parse_codex_output,
    parse_fx_output,
    merge_proxy_telemetry,
    parse_telemetry,
)
from eval_grading import (
    capture_git_diff,
    format_django_target,
    format_sympy_targets,
    build_test_command,
    grade_patch,
)
from eval_report import (
    load_existing_results,
    append_result,
    generate_report,
)
from eval_runner import (
    parse_args,
    main,
)


if __name__ == "__main__":
    raise SystemExit(main())
