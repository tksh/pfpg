export { adjustLayoutIfNotMobile, initViewportLister };

function initViewportLister(): void {
  const viewport = globalThis.visualViewport;
  if (viewport === null) {
    throw new Error("initViewportLister: globalThis.visualViewport is null");
  }
  viewport.addEventListener("resize", () => {
    console.debug("viewport changed.");
    adjustLayoutIfNotMobile();
  });
}

function adjustLayoutIfNotMobile(_reason?: string): void {
  const newOutputBoxSize = getNewOutputBoxSize();

  // ウィンドウサイズによって 適用するかどうかを判定する
  if (globalThis.innerWidth > 512) { // モバイルではない場合 JSで レイアウトを調節する
    console.debug(
      "window.innerWidth > 512, window.innerWidth, window.innerHeight: ",
      globalThis.innerWidth,
      globalThis.innerHeight,
    );
    resizeOutputRectBoxes(newOutputBoxSize);
  } else { // モバイルの場合 何もしない (CSSだけで レイアウトは 機能している)
    console.debug(`window.innerWidth < 512`);
  }
}

function resizeOutputRectBoxes(newOutputBoxSize: number): void {
  // PNG画像と SVGテキストエリアの boxの それぞれ 縦と横のサイズを 全て同じ値に変更する => ２つの 同じサイズの 正方形div が 並ぶ
  const imgBoxElem = document.getElementById("img-box");
  if (imgBoxElem === null) {
    throw new Error("resizeOutputRectBoxes: missing element #img-box");
  }
  const sidePanelBoxElem = document.getElementById("side-panel-box");
  if (sidePanelBoxElem === null) {
    throw new Error(
      "resizeOutputRectBoxes: missing element #side-panel-box",
    );
  }

  imgBoxElem.style.height = newOutputBoxSize + "px";
  imgBoxElem.style.width = newOutputBoxSize + "px";
  sidePanelBoxElem.style.height = newOutputBoxSize + "px";
  sidePanelBoxElem.style.width = newOutputBoxSize + "px";
}

function getNewOutputBoxSize(): number {
  // Get the element rect sizes

  // window.innerHeightを使用してビューポートの高さを取得
  const windowInnerHeight = globalThis.innerHeight;
  console.debug("windowInnerHeight: ", windowInnerHeight);

  // <body>
  const bodyElem = document.querySelector("body");
  if (bodyElem === null) {
    throw new Error("getNewOutputBoxSize: missing element body");
  }
  const bodyRect = bodyElem.getBoundingClientRect();
  console.debug("body: ", bodyRect.width, bodyRect.height);

  // <header>
  const headerElem = document.querySelector("header");
  if (headerElem === null) {
    throw new Error("getNewOutputBoxSize: missing element header");
  }
  const headerRect = headerElem.getBoundingClientRect();
  console.debug("headerRect.height: ", headerRect.height);

  // <main>
  const mainElem = document.querySelector("main");
  if (mainElem === null) {
    throw new Error("getNewOutputBoxSize: missing element main");
  }
  const mainRect = mainElem.getBoundingClientRect();
  console.debug("main: ", mainRect.width, mainRect.height);

  // <div id="img-box">
  const imgBoxElem = document.getElementById("img-box");
  if (imgBoxElem === null) {
    throw new Error("getNewOutputBoxSize: missing element #img-box");
  }
  const imgBoxRect = imgBoxElem.getBoundingClientRect();
  console.debug("img-box: ", imgBoxRect.width, imgBoxRect.height);

  // Result size will be same as above "img-box" rect
  // <div id="side-panel-box">
  const sidePanelBoxElem = document.getElementById("side-panel-box");
  if (sidePanelBoxElem === null) {
    throw new Error("getNewOutputBoxSize: missing element #side-panel-box");
  }
  const sidePanelBoxRect = sidePanelBoxElem.getBoundingClientRect();
  console.debug(
    "side-panel-box: ",
    sidePanelBoxRect.width,
    sidePanelBoxRect.height,
  );

  // Calc

  // About Height

  // header + main の height を算出
  const headerAndMainHeight = headerRect.height + mainRect.height;
  console.debug("headerAndMainHeight (header + main):", headerAndMainHeight);

  // window.innerHeight と比較してどちらが 大きい数値か？ (画面から はみ出ているか？ そうではないか？)
  // はみ出ていたら diffHeight の分だけ 正方形 (imgBoxElem, sidePanelBoxElem) の box を小さくする
  const diffHeight = Math.round(globalThis.innerHeight - headerAndMainHeight);
  console.debug(
    `diffHeight (window.innerHeight - headerAndMainHeight) = ${globalThis.innerHeight} - ${headerAndMainHeight} = ${diffHeight}`,
  );

  // 'img-box', 'side-panel-box' に適用すべき imgBoxHeightNew を算出
  const imgBoxHeightNew = Math.round(imgBoxRect.height + diffHeight);
  console.debug(
    "imgBoxRect.height => imgBoxHeightNew: ",
    imgBoxRect.height,
    imgBoxHeightNew,
  );

  // About Width

  // Get the info header size to define the width limit

  // <div id="png-info">
  const pngInfoElem = document.getElementById("png-info");
  if (pngInfoElem === null) {
    throw new Error("getNewOutputBoxSize: missing element #png-info");
  }
  const pngInfoRect = pngInfoElem.getBoundingClientRect();
  console.debug("pngInfo: ", pngInfoRect.width, pngInfoRect.height);

  // Width limit
  // Browser default root font size = 1 rem = 16px
  // Each side has `1rem` spaces (in not mobile view, window.innerWidth > 512)
  const imgWidthLimit = pngInfoRect.width - (16 * 2);

  // imgWidthLimit と比較してどちらが 大きい数値か？ (画面から はみ出ているか？ そうではないか？)
  // はみ出ていたら diffWidth の分だけ 正方形 (imgBoxElem, sidePanelBoxElem) の box を小さくする
  const diffWidth = Math.round(imgWidthLimit - imgBoxHeightNew);
  console.debug(
    `diffWidth (imgWidthLimit - imgBoxHeightNew) = ${imgWidthLimit} - ${imgBoxHeightNew} = ${diffWidth}`,
  );

  // 'img-box', 'side-panel-box' に適用すべき imgBoxWidthNew を算出
  const imgBoxWidthNew = Math.round(imgBoxHeightNew + diffWidth);
  console.debug(
    "imgBoxHeightNew, imgBoxWidthNew: ",
    imgBoxHeightNew,
    imgBoxWidthNew,
  );

  // Calculated size for adjusting boxes
  // 2つの数値を比較し 小さい方を 新しい変数に代入
  const newOutputBoxSize = imgBoxHeightNew < imgBoxWidthNew
    ? imgBoxHeightNew
    : imgBoxWidthNew;

  console.debug(
    "imgBoxRect.width, imgBoxRect.height, newOutputBoxSize, sidePanelBoxRect.width, sidePanelBoxRect.height, newOutputBoxSize: ",
    imgBoxRect.width,
    imgBoxRect.height,
    sidePanelBoxRect.width,
    sidePanelBoxRect.height,
    newOutputBoxSize,
  );
  return newOutputBoxSize;
}
