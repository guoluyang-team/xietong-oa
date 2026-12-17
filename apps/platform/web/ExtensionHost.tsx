import { useEffect, useState } from "react";
import type { ProductCapability } from "../../../packages/contracts/modules";
import { api } from "../../../packages/web/api";
import { Button, Empty, Field } from "../../../packages/web/ui";
import { AppHost } from "./AppHost";
export function ExtensionHost({ entry }: { entry: ProductCapability }) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [selected] = useState(
      new URLSearchParams(location.search).get("installation") || "",
    );
  const select = (id: string) => {
    location.assign(
      entry.path + (id ? `?installation=${encodeURIComponent(id)}` : ""),
    );
  };
  const extensionId = entry.path.split("/").filter(Boolean).at(-1)!;
  const [query, setQuery] = useState("");
  const refresh = async () => {
    try {
      setData(
        await api("platform", `/app-extensions/${entry.module}/${extensionId}`),
      );
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void refresh();
  }, [entry.id]);
  const installation = data?.installations.find((i: any) => i.id === selected);
  return (
    <>
      <div className="oa-page-heading">
        <div>
          <h1>{entry.name}</h1>
          <p className="oa-page-description">{entry.description}</p>
        </div>
        {selected && (
          <Button secondary onClick={() => select("")}>
            返回团队列表
          </Button>
        )}
      </div>
      {error && (
        <div role="alert" className="oa-error">
          {error}{" "}
          <Button secondary onClick={refresh}>
            重试
          </Button>
        </div>
      )}
      {!data && !error && (
        <div className="oa-loading">正在加载可服务的团队…</div>
      )}
      {installation ? (
        <>
          <p className="oa-muted">
            {installation.team_name} · {installation.team_code} ·{" "}
            {installation.version}
          </p>
          <AppHost
            key={selected}
            appId={entry.module!}
            extensionId={extensionId}
            installationId={selected}
          />
        </>
      ) : (
        data && (
          <>
            <Field label="搜索团队">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="团队名称或编号"
              />
            </Field>
            <div className="oa-panel">
              <table className="oa-table">
                <thead>
                  <tr>
                    <th>团队</th>
                    <th>团队编号</th>
                    <th>应用版本</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {data.installations
                    .filter((i: any) =>
                      (i.team_name + " " + i.team_code).includes(query),
                    )
                    .map((i: any) => (
                      <tr key={i.id}>
                        <td>{i.team_name}</td>
                        <td>{i.team_code}</td>
                        <td>{i.version}</td>
                        <td>
                          <Button secondary onClick={() => select(i.id)}>
                            进入服务
                          </Button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {!data.installations.length && (
                <Empty>暂无可服务的应用安装</Empty>
              )}
            </div>
          </>
        )
      )}
    </>
  );
}
