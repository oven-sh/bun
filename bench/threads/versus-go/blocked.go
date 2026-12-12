package main

import "sync"

func blockedMain() {
	measure(func() (sum int) {
		replies := make([]int32, size)
		if serial {
			callbacks := make([]func(int32), size)
			for id := range size {
				callbacks[id] = func(message int32) { replies[id] = mix(int32(id), message) }
			}
			for id, callback := range callbacks {
				callback(int32(size - id))
			}
		} else {
			inboxes := make([]chan int32, size)
			var started, finished sync.WaitGroup
			started.Add(size)
			for id := range size {
				inboxes[id] = make(chan int32, 1)
				finished.Go(func() {
					started.Done()
					replies[id] = mix(int32(id), <-inboxes[id])
				})
			}
			started.Wait()
			extra["beforeWake"] = elapsed()
			for id, inbox := range inboxes {
				inbox <- int32(size - id)
			}
			finished.Wait()
		}
		for _, reply := range replies {
			sum += int(reply)
		}
		return
	}, same)
}
