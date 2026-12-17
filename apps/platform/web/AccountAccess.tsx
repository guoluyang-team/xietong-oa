import { useState } from "react";
import { mutate } from "../../../packages/web/api";
import { Field, Form } from "../../../packages/web/ui";

type Mode = "login" | "register" | "recover" | "help";
export function Login({
  onLogin,
  connectionError,
}: {
  onLogin: () => Promise<void>;
  connectionError?: string;
}) {
  const [mode, setMode] = useState<Mode>("login");
  const [message, setMessage] = useState("");
  const titles = {
    login: "登录工作平台",
    register: "注册个人账号",
    recover: "找回密码",
    help: "登录帮助",
  };
  function choose(value: Mode) {
    setMode(value);
    setMessage("");
  }
  return (
    <div className="oa-login">
      <section className="oa-login-story">
        <a className="oa-brand" href="/">
          <img src="/icon.svg" alt="" />
          <strong>协同办公系统</strong>
        </a>
        <div>
          <div className="oa-eyebrow">团队协作 · 清晰有序</div>
          <h1>
            汇聚工作，
            <br />
            协同每一步。
          </h1>
        </div>
        <p>一个账号，连接不同团队与工作应用</p>
      </section>
      <section className="oa-login-form">
        <div>
          <h1>{titles[mode]}</h1>
          {mode === "help" ? (
            <div className="oa-access-help">
              <h2>忘记密码</h2>
              <p>
                使用注册且已验证的邮箱申请重置。团队管理员不会查看或代设您的个人密码。
              </p>
              <button
                className="oa-text-link"
                onClick={() => choose("recover")}
              >
                申请密码重置
              </button>
              <h2>没有收到验证邮件</h2>
              <p>
                先用注册邮箱登录，再选择“重新发送验证邮件”。请同时检查垃圾邮件；较早的验证链接在重发后失效。
              </p>
              <h2>邀请与团队访问</h2>
              <p>
                用受邀邮箱登录并完成验证，通过页头“收到的邀请”查看并处理邀请。未获得应用权限时，请联系该团队管理员。
              </p>
              <h2>无法连接或账号停用</h2>
              <p>
                连接失败可稍后重试；账号停用请联系平台服务人员。应用访问或岗位授权问题，请联系所在团队的管理员。
              </p>
            </div>
          ) : (
            <Form
              key={mode}
              submit={
                mode === "register"
                  ? "注册并验证邮箱"
                  : mode === "recover"
                    ? "发送重置邮件"
                    : "登录"
              }
              onSubmit={async (f) => {
                if (mode === "recover") {
                  const r = await mutate("platform", "/auth/forgot-password", {
                    email: f.get("email"),
                  });
                  setMessage(r.message);
                  return;
                }
                if (mode === "register") {
                  const r = await mutate("platform", "/auth/register", {
                    name: f.get("name"),
                    email: f.get("email"),
                    password: f.get("password"),
                  });
                  setMessage(r.message);
                  setMode("login");
                  return;
                }
                await mutate("platform", "/auth/login", {
                  email: f.get("email"),
                  password: f.get("password"),
                });
                await onLogin();
              }}
            >
              {mode === "register" && (
                <Field label="姓名" required>
                  <input
                    name="name"
                    maxLength={80}
                    required
                    autoComplete="name"
                  />
                </Field>
              )}
              <Field label="工作邮箱" required>
                <input
                  name="email"
                  type="email"
                  autoComplete="username"
                  placeholder="name@company.com"
                  maxLength={190}
                  required
                />
              </Field>
              {mode !== "recover" && (
                <Field label="密码" required>
                  <input
                    name="password"
                    type="password"
                    autoComplete={
                      mode === "register" ? "new-password" : "current-password"
                    }
                    placeholder={
                      mode === "register" ? "至少 10 位密码" : "请输入密码"
                    }
                    minLength={mode === "register" ? 10 : 1}
                    maxLength={128}
                    required
                  />
                </Field>
              )}
              {connectionError && (
                <div className="oa-error" role="alert">
                  {connectionError}
                </div>
              )}
            </Form>
          )}
          {message && (
            <p className="oa-access-result" role="status">
              {message}
            </p>
          )}
          <div className="oa-access-links">
            {mode !== "login" && (
              <button className="oa-text-link" onClick={() => choose("login")}>
                返回登录
              </button>
            )}
            {mode === "login" && (
              <>
                <button
                  className="oa-text-link"
                  onClick={() => choose("register")}
                >
                  注册个人账号
                </button>
                <button
                  className="oa-text-link"
                  onClick={() => choose("recover")}
                >
                  忘记密码
                </button>
                <button className="oa-text-link" onClick={() => choose("help")}>
                  登录帮助
                </button>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
export function ResetPassword() {
  const token = new URLSearchParams(location.search).get("token") || "";
  const [done, setDone] = useState(false);
  return (
    <main className="oa-account-page oa-panel oa-panel-body">
      <h1>{done ? "密码已重置" : "设置新密码"}</h1>
      {done ? (
        <p role="status">原有登录已失效，请使用新密码重新登录。</p>
      ) : (
        <Form
          submit="重置密码"
          onSubmit={async (f) => {
            if (f.get("password") !== f.get("confirm"))
              throw Error("两次输入的密码不一致");
            await mutate("platform", "/auth/reset-password", {
              token,
              password: f.get("password"),
            });
            setDone(true);
            history.replaceState(null, "", "/reset-password");
          }}
        >
          <Field label="新密码" required hint="至少 10 位">
            <input
              type="password"
              name="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              required
            />
          </Field>
          <Field label="再次输入新密码" required>
            <input
              type="password"
              name="confirm"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              required
            />
          </Field>
        </Form>
      )}
      <a className="oa-text-link" href="/">
        返回登录
      </a>
    </main>
  );
}
