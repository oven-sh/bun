// The collector and the scheduler work differently once there has been a second thread.
new Thread(() => {}).join();
