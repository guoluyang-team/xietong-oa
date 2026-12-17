export type UploadEvent = {
  id: string;
  name: string;
  progress: number;
  status: "uploading" | "done" | "failed";
  message?: string;
};
export const uploadEvent = "oa-upload-progress";
export function uploadRequest<T>(
  target: string,
  options: RequestInit,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest(),
      id = crypto.randomUUID();
    const names = Array.from((options.body as FormData).values())
      .filter((v): v is File => v instanceof File && v.size > 0)
      .map((v) => v.name);
    const name = names.join("、") || "文件";
    const emit = (
      status: UploadEvent["status"],
      progress: number,
      message?: string,
    ) =>
      window.dispatchEvent(
        new CustomEvent<UploadEvent>(uploadEvent, {
          detail: { id, name, progress, status, message },
        }),
      );
    xhr.open(options.method || "POST", target);
    xhr.withCredentials = true;
    new Headers(options.headers).forEach((value, key) =>
      xhr.setRequestHeader(key, value),
    );
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable)
        emit("uploading", Math.round((e.loaded / e.total) * 100));
    };
    xhr.onerror = () => {
      const message = "网络中断，请重新打开单据核对已上传文件后再试";
      emit("failed", 0, message);
      reject(new Error(message));
    };
    xhr.onload = () => {
      let data: any;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = { error: "服务暂时不可用" };
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        emit("done", 100);
        resolve(data);
      } else {
        const message = data.error || "上传失败";
        emit("failed", 0, message);
        reject(Object.assign(new Error(message), { status: xhr.status }));
      }
    };
    emit("uploading", 0);
    xhr.send(options.body as FormData);
  });
}
