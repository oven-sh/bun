function multipartBody(boundary) {
  return `--${boundary}\r\nContent-Disposition: form-data; name="x"\r\n\r\n1\r\n--${boundary}--\r\n`;
}

[
  ["multipart/form-data;BOUNDARY=b", "b"],
  ["multipart/form-data;boundary=\"a\\\"b\"", "a\"b"],
  ["multipart/form-data;boundary=;boundary=b", "b"],
  ["multipart/form-data;boundary= ;boundary=b", "b"],
  ["multipart/form-data;boundary=b;BOUNDARY=c", "b"],
].forEach(([contentType, boundary]) => {
  promise_test(async () => {
    const response = new Response(multipartBody(boundary), { headers: { "Content-Type": contentType } });
    const formData = await response.formData();
    assert_equals(formData.get("x"), "1");
  }, `formData() with Content-Type: ${contentType}`);
});

[
  ["multipart/ form-data;boundary=b", multipartBody("b")],
  ["application/ x-www-form-urlencoded", "x=1"],
].forEach(([contentType, body]) => {
  promise_test(t => {
    const response = new Response(body, { headers: { "Content-Type": contentType } });
    return promise_rejects_js(t, TypeError, response.formData());
  }, `formData() rejects Content-Type: ${contentType}`);
});
