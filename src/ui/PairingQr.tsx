import { useEffect, useState } from "react";

function secondsLeft(expiresAt: number) {
  return Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
}

// Each new token gets its own component. A slow QR import must not leave
// the previous image on screen or make a valid code look expired.
export function PairingQr({ value, expiresAt }: { value: string; expiresAt: number }) {
  const [remaining, setRemaining] = useState(() => secondsLeft(expiresAt));
  const [image, setImage] = useState<string | null>();

  useEffect(() => {
    if (!secondsLeft(expiresAt)) {
      setRemaining(0);
      return;
    }
    let disposed = false;
    const timer = setInterval(() => {
      const seconds = secondsLeft(expiresAt);
      setRemaining(seconds);
      if (!seconds) clearInterval(timer);
    }, 1000);
    void import("qrcode")
      .then(({ default: QRCode }) => QRCode.toDataURL(value, {
        width: 300, margin: 2, errorCorrectionLevel: "M",
      }))
      .then((url) => { if (!disposed) setImage(url); })
      .catch(() => { if (!disposed) setImage(null); });
    return () => { disposed = true; clearInterval(timer); };
  }, [value, expiresAt]);

  if (!remaining) return <p>配对码已过期，请重新生成。</p>;
  return (
    <>
      {image ? (
        <img src={image} alt="Progress 一次性设备配对码" />
      ) : (
        <p role="status">{image === null ? "二维码加载失败，可复制下方配对码内容。" : "正在生成二维码…"}</p>
      )}
      <p>{remaining} 秒后过期 · 只能使用一次</p>
    </>
  );
}
