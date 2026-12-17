// 固定种子生成山脊和松林，窗口缩放时保留同一幅风景
export function Hills() {
  let seed = 78;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const layers = [
    [
      115, 78, 84, 61, 76, 47, 62, 30, 48, 35, 60, 54, 70, 43, 64, 47, 60, 37,
      43, 26, 35,
    ],
    [
      132, 119, 91, 95, 82, 91, 72, 84, 71, 66, 80, 58, 42, 60, 73, 58, 40, 49,
      22, 36, 29,
    ],
    [
      148, 140, 117, 119, 94, 85, 97, 103, 94, 82, 89, 101, 92, 78, 64, 72, 64,
      52, 58, 40, 28,
    ],
    [
      156, 159, 153, 141, 120, 110, 119, 105, 111, 115, 126, 119, 110, 94, 103,
      88, 75, 81, 69, 62, 56,
    ],
    [
      180, 170, 169, 160, 161, 158, 140, 134, 139, 151, 144, 138, 137, 128, 122,
      120, 110, 97, 92, 78, 67,
    ],
  ];
  return (
    <svg
      className="hills"
      viewBox="0 0 600 160"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="fog" x2="0" y2="1">
          <stop stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#f6fffb" stopOpacity=".85" />
        </linearGradient>
      </defs>
      <circle cx="312" cy="51" r="27" fill="#ffbf83" />
      {layers.map((ys, i) => {
        let path = "",
          trees = "";
        for (let x = 0; x < 600; x++) {
          const j = Math.floor(x / 30),
            y =
              ys[j] +
              ((ys[j + 1] - ys[j]) * (x % 30)) / 30 +
              Math.sin(x * 0.38) * 1.4 +
              rand() * 3;
          path += x + "," + Math.round(y) + " ";
          if (i > 1 && rand() < 0.46) {
            const h = Math.round(rand() ** 3 * (i - 1) * 9 + 3);
            trees +=
              "M" +
              x +
              " " +
              Math.round(y + 4) +
              "l" +
              h * 0.19 +
              " 0 -" +
              h * 0.19 +
              " -" +
              h +
              " -" +
              h * 0.19 +
              " " +
              h +
              "Z";
          }
        }
        return (
          <g key={i}>
            <g
              fill={["#b4d8d0", "#8fc2ba", "#589f96", "#287d76", "#145b59"][i]}
            >
              <polygon points={"0,160 " + path + "600,160"} />
              <path d={trees} />
            </g>
            {i < 4 && <rect width="600" height="160" fill="url(#fog)" />}
          </g>
        );
      })}
      {[
        [209, 46],
        [238, 32],
        [252, 49],
        [385, 23],
      ].map(([x, y]) => (
        <path
          key={x}
          d={"M" + x + " " + y + "q6 0 8 4q3 -5 9 -6"}
          stroke="#43716c"
          fill="none"
          strokeWidth="1.4"
        />
      ))}
    </svg>
  );
}
