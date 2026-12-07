use tonic_build::manual::{Builder, Method, Service};

// The service of proto/helloworld.proto, written out so that the build needs no protoc.
fn main() {
    let greeter = Service::builder()
        .package("helloworld")
        .name("Greeter")
        .method(
            Method::builder()
                .name("say_hello")
                .route_name("SayHello")
                .input_type("super::HelloRequest")
                .output_type("super::HelloReply")
                .codec_path("tonic::codec::ProstCodec")
                .build(),
        )
        .build();
    Builder::new().build_client(false).compile(&[greeter]);
}
