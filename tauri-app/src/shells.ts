/** 一个可创建的终端 shell(后端 list_shells 返回,跨平台检测)。 */
export interface ShellInfo {
  /** 展示名:"zsh"、"PowerShell 7"、"Git Bash"、"WSL · Ubuntu" */
  name: string;
  /** 可执行文件完整路径 */
  program: string;
  /** 启动参数(Unix 登录 "-l";WSL 发行版 ["-d", name];cmd/pwsh 为空) */
  args: string[];
}

/** WSL 发行版共享同一可执行文件，参数也属于配置标识。 */
export function shellKey(sh: ShellInfo) {
  return JSON.stringify([sh.program, ...sh.args]);
}

export function selectedShell(shells: ShellInfo[], settings: { shell: string; shellArgs?: string[] }) {
  const matches = shells.filter(s => s.program === settings.shell);
  if (settings.shellArgs) {
    return matches.find(s => JSON.stringify(s.args) === JSON.stringify(settings.shellArgs));
  }
  // 旧设置只有路径，不能猜测 WSL 发行版。
  return matches.find(s => !s.args.includes("-d"));
}
