// 見本では使わない node の口（束ねに入っても呼ばれない）
const stub = new Proxy(function () {}, { get: () => stub, apply: () => stub });
export default stub;
